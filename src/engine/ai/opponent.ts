/**
 * ai/opponent.ts — AI opponents (M2 Phase 3) + full-game simulator.
 *
 * The AI sees ONLY what a human in its seat would see: its own rack, all
 * exposures, and the discard pile. All choices route through the same
 * Lightbulb evaluation a human gets — the AI is literally "a player who
 * always presses the Lightbulb." Tie-breaks use the seeded RNG, so entire
 * games are reproducible from a seed.
 *
 * Difficulty note: this is the "standard" opponent. Difficulty levels
 * (Phase 4) will blunt it by adding noise to the Lightbulb ranking rather
 * than by peeking — the AI never reads hidden state at any difficulty.
 */

import { Tile, tileKey } from "../tiles";
import { Card, GROUP_SIZE, GroupKind } from "../card/schema";
import { Rng, makeRng } from "../rng";
import {
  GamePlayState, Claim, discard, resolveClaims, declareMahjSelf,
  exchangeJoker, startPlay, fullHandTiles,
} from "../gameplay/turns";
import { matchCard } from "../engine/matcher";
import { lightbulb } from "../engine/lightbulb";
import { Deal, Seat, SEATS, dealNewGame } from "../wall";

/** Pick this seat's discard: the least useful tile per the Lightbulb. */
export function aiChooseDiscard(
  state: GamePlayState, seat: Seat, card: Card, rng: Rng,
): Tile {
  const rec = lightbulb(state, seat, card);
  const cands = rec.discardCandidates;
  // Candidates are sorted least-useful first. Randomize ONLY among tiles
  // the top hand does not keep (true junk), so seeds vary games without
  // ever leaking a needed tile.
  const top = rec.top;
  const junkCount = top
    ? cands.filter((t) => !top.keepKeys.includes(tileKey(t)) && tileKey(t) !== "JK").length
    : cands.length;
  const pool = Math.max(1, Math.min(junkCount, 3));
  return cands[Math.floor(rng() * pool)]!;
}

/** Should this seat claim the pending discard? Mahj first, then exposure. */
export function aiConsiderClaim(
  state: GamePlayState, seat: Seat, card: Card,
): Claim | null {
  if (!state.pending || state.pending.by === seat) return null;
  if (state.deadSeats.includes(seat)) return null;
  const t = state.pending.tile;

  // 1. Mahj on the discard?
  const tiles = fullHandTiles(state, seat, t);
  const wins = matchCard(tiles, card).filter((m) => {
    const hand = card.hands.find((h) => h.id === m.handId)!;
    return !hand.concealed || state.exposures[seat]!.length === 0;
  });
  if (wins.length > 0) {
    // Take the highest-value winning hand.
    const bestWin = wins
      .map((m) => ({ m, v: card.hands.find((h) => h.id === m.handId)!.value }))
      .sort((a, b) => b.v - a.v)[0]!;
    return { seat, type: "mahj", handId: bestWin.m.handId };
  }

  // 2. Exposure toward the current top hand?
  if (t.kind === "joker") return null;
  const rec = lightbulb(state, seat, card);
  if (!rec.top || rec.top.value <= 0) return null;
  const top = rec.top;
  const hand = card.hands.find((h) => h.id === top.handId)!;
  if (hand.concealed) return null; // exposing would kill the hand
  const k = tileKey(t);
  // The discard must serve a 3+ group of the top hand we still need.
  const need = top.needs.find((n) => n.key === k && n.jokerEligible);
  const kept = top.keepKeys.filter((x) => x === k).length;
  if (!need && kept === 0) return null;
  const rack = state.racks[seat]!;
  const naturalsHeld = rack.filter((x) => tileKey(x) === k).length;
  const jokersHeld = rack.filter((x) => x.kind === "joker").length;
  // Find the group size for this key in the hand's structure (3+ only).
  const groupSizes = hand.groups
    .map((g) => GROUP_SIZE[g.kind])
    .filter((n) => n >= 3);
  const target = groupSizes.find((n) => naturalsHeld + jokersHeld >= n - 1 && naturalsHeld >= 1);
  if (!target) return null;
  const kind = (Object.keys(GROUP_SIZE) as GroupKind[])
    .find((g) => GROUP_SIZE[g] === target)!;
  const jokersFromRack = Math.max(0, target - 1 - naturalsHeld);
  return { seat, type: "exposure", kind, jokersFromRack };
}

/** Take the current seat's whole turn. Returns the next state. */
export function aiTakeTurn(
  state: GamePlayState, seat: Seat, card: Card, rng: Rng,
): GamePlayState {
  let s = state;

  // 1. Self-drawn Mahj?
  const wins = matchCard(fullHandTiles(s, seat), card).filter((m) => {
    const hand = card.hands.find((h) => h.id === m.handId)!;
    return !hand.concealed || s.exposures[seat]!.length === 0;
  });
  if (wins.length > 0) {
    const r = declareMahjSelf(s, seat, wins[0]!.handId, card);
    if (r.ok) return r.state!;
  }

  // 2. Free joker upgrades: swap naturals for any exposed jokers.
  let exchanged = true;
  while (exchanged) {
    exchanged = false;
    outer: for (const target of SEATS) {
      const exps = s.exposures[target]!;
      for (let i = 0; i < exps.length; i++) {
        if (!exps[i]!.tiles.some((x) => x.kind === "joker")) continue;
        const key = exps[i]!.tileKey;
        const natural = s.racks[seat]!.find((x) => tileKey(x) === key);
        if (!natural) continue;
        const r = exchangeJoker(s, seat, natural, target, i);
        if (r.ok) { s = r.state!; exchanged = true; break outer; }
      }
    }
  }

  // 3. Discard the least useful tile.
  const tile = aiChooseDiscard(s, seat, card, rng);
  const r = discard(s, seat, tile);
  return r.ok ? r.state! : s;
}

/* ---------------- full-game simulator ---------------- */

export interface SimResult {
  seed: string;
  turns: number;
  state: GamePlayState;
}

/**
 * Run a complete AI-vs-AI game from a seed. Charleston is skipped (it
 * redistributes but never changes legality; AI Charleston strategy comes
 * with Phase 4 difficulty work). Hard iteration cap guards against
 * engine-loop regressions.
 */
export function runAiGame(seed: string, card: Card, deal?: Deal): SimResult {
  const d = deal ?? dealNewGame(seed);
  const rng = makeRng(seed + "-ai");
  let s = startPlay(d);
  let turns = 0;

  while (s.phase !== "finished" && turns < 400) {
    turns++;
    if (s.phase === "awaiting_discard") {
      s = aiTakeTurn(s, s.currentSeat, card, rng);
    } else if (s.phase === "claim_window") {
      const claims: Claim[] = [];
      for (const seat of SEATS) {
        const c = aiConsiderClaim(s, seat, card);
        if (c) claims.push(c);
      }
      const r = resolveClaims(s, claims, card);
      if (!r.ok) break;
      s = r.state!;
    }
  }
  return { seed, turns, state: s };
}
