/**
 * gameplay/turns.ts — The play-phase turn loop (M2 Phase 2).
 *
 * Covers: draw → (joker exchange) → discard; the claim window on every
 * discard with correct precedence (Mahj beats exposure; ties go to the
 * seat nearest the discarder in turn order); exposures (pung/kong/quint/
 * sextet, natural discard + rack tiles/jokers); joker exchange against
 * ANY player's exposed joker; dead hands (false Mahj → hand is dead and
 * the player sits out — correction #6); wall game on exhaustion; and
 * scoring on a valid Mahj.
 *
 * Design: pure reducer style. Every action takes a GamePlayState and
 * returns { ok, state?, error?, events }. The state is never mutated.
 * The UI (or AI driver) decides WHEN to call actions; the engine decides
 * WHETHER they are legal. Nothing here reads hidden information.
 *
 * Simplification (documented): after a false Mahj on a claimed discard,
 * the discard goes to the pile and play continues from the next live
 * seat after the discarder. Table-rule variations can refine this later.
 */

import { Tile, TileKey, tileKey } from "../tiles";
import { Deal, Seat, drawTile as wallDraw } from "../wall";
import { Card, CardHand, GROUP_SIZE, GroupKind } from "../card/schema";
import { validateMahj, MatchResult } from "../engine/matcher";
import { computePayouts, Payout } from "../engine/scoring";

export interface Exposure {
  kind: GroupKind; // pung | kong | quint | sextet (never pair/single)
  tileKey: TileKey; // the natural tile the group represents
  tiles: Tile[]; // actual tiles shown, jokers included as jokers
}

export type PlayPhase =
  | "awaiting_discard" // current seat holds 14 (rack+exposures)
  | "claim_window" // a discard is pending; claims may be lodged
  | "finished";

export interface PendingDiscard {
  tile: Tile;
  by: Seat;
}

export interface GameResult {
  kind: "mahj" | "wall_game";
  winner?: Seat;
  handId?: string;
  match?: MatchResult;
  payouts?: Payout[];
}

export interface GamePlayState {
  phase: PlayPhase;
  wall: Tile[]; // remaining draw pile (index 0 = next)
  racks: Tile[][]; // concealed tiles per seat
  exposures: Exposure[][]; // face-up groups per seat
  discardPile: Tile[]; // settled, unclaimable discards
  pending: PendingDiscard | null;
  currentSeat: Seat;
  deadSeats: Seat[];
  result: GameResult | null;
  /** Append-only human-readable event log (for the UI game log). */
  events: string[];
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  state?: GamePlayState;
}

const seatName = (s: Seat) => `Seat ${s}`;

function clone(s: GamePlayState): GamePlayState {
  return {
    phase: s.phase,
    wall: s.wall.slice(),
    racks: s.racks.map((r) => r.slice()),
    exposures: s.exposures.map((e) => e.map((x) => ({ ...x, tiles: x.tiles.slice() }))),
    discardPile: s.discardPile.slice(),
    pending: s.pending ? { ...s.pending } : null,
    currentSeat: s.currentSeat,
    deadSeats: s.deadSeats.slice(),
    result: s.result,
    events: s.events.slice(),
  };
}

const fail = (error: string): ActionResult => ({ ok: false, error });

/** All tiles a seat "owns" for hand validation: rack + exposed tiles. */
export function fullHandTiles(s: GamePlayState, seat: Seat, extra?: Tile): Tile[] {
  const tiles = [
    ...s.racks[seat]!,
    ...s.exposures[seat]!.flatMap((e) => e.tiles),
  ];
  if (extra) tiles.push(extra);
  return tiles;
}

function isDead(s: GamePlayState, seat: Seat): boolean {
  return s.deadSeats.includes(seat);
}

function nextLiveSeat(s: GamePlayState, from: Seat): Seat {
  for (let i = 1; i <= 4; i++) {
    const seat = ((from + i) % 4) as Seat;
    if (!isDead(s, seat)) return seat;
  }
  return from; // unreachable while ≥1 live seat exists
}

function removeByKey(rack: Tile[], key: TileKey, n: number): Tile[] | null {
  const rest = rack.slice();
  for (let i = 0; i < n; i++) {
    const idx = rest.findIndex((t) => tileKey(t) === key);
    if (idx === -1) return null;
    rest.splice(idx, 1);
  }
  return rest;
}

/** Begin play from a completed deal (post-Charleston). East discards first. */
export function startPlay(deal: Deal): GamePlayState {
  return {
    phase: "awaiting_discard",
    wall: deal.wall.slice(),
    racks: deal.hands.map((h) => h.slice()),
    exposures: [[], [], [], []],
    discardPile: [],
    pending: null,
    currentSeat: 0,
    deadSeats: [],
    result: null,
    events: ["Play begins. East to discard."],
  };
}

/** Current seat discards a tile from their rack. Opens the claim window. */
export function discard(s: GamePlayState, seat: Seat, tile: Tile): ActionResult {
  if (s.phase !== "awaiting_discard") return fail("Not awaiting a discard.");
  if (seat !== s.currentSeat) return fail("Not this seat's turn.");
  if (isDead(s, seat)) return fail("Dead hands cannot act.");

  const next = clone(s);
  const rest = removeByKey(next.racks[seat]!, tileKey(tile), 1);
  if (!rest) return fail("Tile not in rack.");
  next.racks[seat] = rest;
  next.pending = { tile, by: seat };
  next.phase = "claim_window";
  next.events.push(`${seatName(seat)} discarded a tile.`);
  return { ok: true, state: next };
}

export type Claim =
  | { seat: Seat; type: "mahj"; handId: string }
  | { seat: Seat; type: "exposure"; kind: GroupKind; jokersFromRack: number };

/**
 * Resolve the claim window. Pass ALL lodged claims at once (possibly
 * empty). Precedence: any Mahj beats any exposure; among equals, the
 * seat closest AFTER the discarder in turn order wins.
 *
 * `card` is needed to validate Mahj claims. A FALSE Mahj claim makes
 * that hand DEAD (correction #6) and resolution continues with the
 * remaining claims.
 */
export function resolveClaims(
  s: GamePlayState,
  claims: Claim[],
  card: Card,
): ActionResult {
  if (s.phase !== "claim_window" || !s.pending) return fail("No claim window open.");
  const { tile: claimedTile, by: discarder } = s.pending;

  const distance = (seat: Seat) => ((seat - discarder + 4) % 4) as number;
  const valid = claims.filter(
    (c) => c.seat !== discarder && !isDead(s, c.seat),
  );
  const ordered = valid.sort((a, b) => {
    const typeRank = (c: Claim) => (c.type === "mahj" ? 0 : 1);
    return typeRank(a) - typeRank(b) || distance(a.seat) - distance(b.seat);
  });

  let next = clone(s);

  for (const claim of ordered) {
    if (claim.type === "mahj") {
      const hand = card.hands.find((h) => h.id === claim.handId);
      if (!hand) {
        next = markDead(next, claim.seat, "claimed Mahj on an unknown hand");
        continue;
      }
      const tiles = fullHandTiles(next, claim.seat, claimedTile);
      const v = validateMahj(tiles, hand, {
        exposureCount: next.exposures[claim.seat]!.length,
        wonOnDiscard: true,
      });
      if (!v.valid) {
        next = markDead(next, claim.seat, `false Mahj (${v.reason})`);
        continue;
      }
      return finishMahj(next, claim.seat, hand, v.match!, "discard", discarder);
    }

    // Exposure claim
    const n = GROUP_SIZE[claim.kind];
    if (n < 3) {
      // Pairs/singles can never be claimed except as part of Mahj.
      continue;
    }
    const key = tileKey(claimedTile);
    if (claimedTile.kind === "joker") continue; // a discarded joker is just a tile; cannot anchor a group
    const naturalsNeeded = n - 1 - claim.jokersFromRack;
    if (naturalsNeeded < 0 || claim.jokersFromRack < 0) continue;
    let rack = next.racks[claim.seat]!;
    const afterNaturals = removeByKey(rack, key, naturalsNeeded);
    if (!afterNaturals) continue; // not enough naturals — claim silently fails
    const afterJokers = removeByKey(afterNaturals, "JK", claim.jokersFromRack);
    if (!afterJokers) continue;

    next.racks[claim.seat] = afterJokers;
    const shown: Tile[] = [claimedTile];
    for (let i = 0; i < naturalsNeeded; i++) shown.push({ ...claimedTile });
    for (let i = 0; i < claim.jokersFromRack; i++) shown.push({ kind: "joker" });
    next.exposures[claim.seat]!.push({ kind: claim.kind, tileKey: key, tiles: shown });
    next.pending = null;
    next.phase = "awaiting_discard";
    next.currentSeat = claim.seat;
    next.events.push(`${seatName(claim.seat)} claimed the discard and exposed a ${claim.kind}.`);
    return { ok: true, state: next };
  }

  // No successful claim: settle the discard, next live seat draws.
  next.discardPile.push(claimedTile);
  next.pending = null;
  const drawer = nextLiveSeat(next, discarder);
  return drawForSeat(next, drawer);
}

function markDead(s: GamePlayState, seat: Seat, reason: string): GamePlayState {
  const next = clone(s);
  if (!next.deadSeats.includes(seat)) next.deadSeats.push(seat);
  next.events.push(`${seatName(seat)} is DEAD: ${reason}. Play continues.`);
  return next;
}

/** A seat may also be declared dead mid-game (e.g. impossible exposures). */
export function declareDead(s: GamePlayState, seat: Seat, reason: string): ActionResult {
  if (s.phase === "finished") return fail("Game is over.");
  if (isDead(s, seat)) return fail("Seat is already dead.");
  let next = markDead(s, seat, reason);
  if (next.deadSeats.length >= 3) {
    // Fewer than two live hands: nothing can be won — wall game.
    next = clone(next);
    next.phase = "finished";
    next.result = { kind: "wall_game" };
    next.events.push("Too few live hands — wall game.");
    return { ok: true, state: next };
  }
  if (seat === next.currentSeat && next.phase === "awaiting_discard") {
    // Dead player's turn is forfeited; next live seat draws.
    return drawForSeat(clone(next), nextLiveSeat(next, seat));
  }
  return { ok: true, state: next };
}

/** Internal: seat draws from the wall; wall exhaustion = wall game. */
function drawForSeat(s: GamePlayState, seat: Seat): ActionResult {
  const next = clone(s);
  const dealLike = { wall: next.wall } as Deal;
  const tile = wallDraw(dealLike);
  next.wall = dealLike.wall;
  if (!tile) {
    next.phase = "finished";
    next.result = { kind: "wall_game" };
    next.events.push("Wall exhausted — wall game. Nobody pays.");
    return { ok: true, state: next };
  }
  next.racks[seat]!.push(tile);
  next.currentSeat = seat;
  next.phase = "awaiting_discard";
  next.events.push(`${seatName(seat)} drew from the wall (${next.wall.length} left).`);
  return { ok: true, state: next };
}

/**
 * Joker exchange (on your turn, while holding 14): swap a natural tile
 * from your rack for an exposed joker in ANY seat's exposure whose group
 * matches that natural.
 */
export function exchangeJoker(
  s: GamePlayState,
  seat: Seat,
  natural: Tile,
  targetSeat: Seat,
  exposureIndex: number,
): ActionResult {
  if (s.phase !== "awaiting_discard") return fail("Joker exchange only on your turn.");
  if (seat !== s.currentSeat) return fail("Not this seat's turn.");
  if (isDead(s, seat)) return fail("Dead hands cannot act.");
  if (natural.kind === "joker") return fail("Must offer a natural tile.");
  if (isDead(s, targetSeat)) return fail("Cannot exchange with a dead hand's exposure.");

  const exp = s.exposures[targetSeat]?.[exposureIndex];
  if (!exp) return fail("No such exposure.");
  if (tileKey(natural) !== exp.tileKey) return fail("Natural does not match the exposed group.");
  const jokerIdx = exp.tiles.findIndex((t) => t.kind === "joker");
  if (jokerIdx === -1) return fail("No joker in that exposure.");

  const next = clone(s);
  const rest = removeByKey(next.racks[seat]!, tileKey(natural), 1);
  if (!rest) return fail("Natural tile not in rack.");
  next.racks[seat] = rest;
  next.exposures[targetSeat]![exposureIndex]!.tiles[jokerIdx] = { ...natural };
  next.racks[seat]!.push({ kind: "joker" });
  next.events.push(`${seatName(seat)} exchanged a natural for an exposed joker.`);
  return { ok: true, state: next };
}

/** Declare Mahj on your own turn (self-drawn). False Mahj = dead hand. */
export function declareMahjSelf(
  s: GamePlayState,
  seat: Seat,
  handId: string,
  card: Card,
): ActionResult {
  if (s.phase !== "awaiting_discard") return fail("Can only declare Mahj on your turn.");
  if (seat !== s.currentSeat) return fail("Not this seat's turn.");
  if (isDead(s, seat)) return fail("Dead hands cannot act.");
  const hand = card.hands.find((h) => h.id === handId);
  if (!hand) return fail("Unknown hand id.");

  const tiles = fullHandTiles(s, seat);
  const v = validateMahj(tiles, hand, {
    exposureCount: s.exposures[seat]!.length,
    wonOnDiscard: false,
  });
  if (!v.valid) {
    let next = markDead(s, seat, `false Mahj (${v.reason})`);
    if (next.deadSeats.length >= 3) {
      next = clone(next);
      next.phase = "finished";
      next.result = { kind: "wall_game" };
      return { ok: true, state: next };
    }
    return drawForSeat(clone(next), nextLiveSeat(next, seat));
  }
  return finishMahj(clone(s), seat, hand, v.match!, "self");
}

function finishMahj(
  s: GamePlayState,
  winner: Seat,
  hand: CardHand,
  match: MatchResult,
  winType: "self" | "discard",
  discarder?: Seat,
): ActionResult {
  const next = clone(s);
  const payouts = computePayouts({
    handValue: hand.value,
    jokerless: match.jokersUsed === 0,
    winnerSeat: winner,
    winType,
    ...(winType === "discard" ? { discarderSeat: discarder! } : {}),
  });
  next.phase = "finished";
  next.pending = null;
  next.result = { kind: "mahj", winner, handId: hand.id, match, payouts };
  next.events.push(
    `${seatName(winner)} declared MAHJ on ${hand.name} (${hand.value})${
      match.jokersUsed === 0 ? " — JOKERLESS, value doubled" : ""
    }.`,
  );
  return { ok: true, state: next };
}
