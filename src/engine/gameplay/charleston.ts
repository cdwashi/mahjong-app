/**
 * gameplay/charleston.ts — The Charleston (corrected FR-3.x).
 *
 * Corrected NMJL sequence (Implementation History correction #1):
 *   First Charleston (mandatory):  RIGHT → ACROSS → LEFT
 *     - the final LEFT pass may be BLIND
 *   Second Charleston (optional; ANY player may stop it): LEFT → ACROSS → RIGHT
 *     - the final RIGHT pass may be BLIND
 *   Courtesy pass: 0–3 tiles exchanged with the player ACROSS;
 *     the count is the LESSER of what the two partners want.
 *
 * Correction #2: JOKERS MAY NEVER BE PASSED — in any pass, blind or not.
 *
 * Blind pass mechanics: the passer commits 0–3 of their OWN tiles and the
 * remainder is taken, sight unseen, from the incoming pass before they may
 * look at it.
 *
 * Seating/direction convention (documented for the whole project):
 * seats 0–3 in counterclockwise TURN ORDER, 0 = East. Your RIGHT neighbor
 * is the next player in turn order = (seat+1)%4; ACROSS = +2; LEFT = +3.
 */

import { Tile, tileKey } from "../tiles";
import { Seat, SEATS } from "../wall";

export type PassDirection = "right" | "across" | "left";

const OFFSET: Record<PassDirection, number> = { right: 1, across: 2, left: 3 };

/** The seat that receives seat s's tiles for a given direction. */
export function receiverOf(seat: Seat, dir: PassDirection): Seat {
  return ((seat + OFFSET[dir]) % 4) as Seat;
}

export interface CharlestonStep {
  /** 0-based index in the full schedule. */
  index: number;
  phase: "first" | "second" | "courtesy";
  direction: PassDirection | "across"; // courtesy is always across
  blindAllowed: boolean;
}

/** The pass schedule. Second Charleston steps are included only if played. */
export function charlestonSchedule(withSecond: boolean): CharlestonStep[] {
  const steps: CharlestonStep[] = [
    { index: 0, phase: "first", direction: "right", blindAllowed: false },
    { index: 1, phase: "first", direction: "across", blindAllowed: false },
    { index: 2, phase: "first", direction: "left", blindAllowed: true },
  ];
  if (withSecond) {
    steps.push(
      { index: 3, phase: "second", direction: "left", blindAllowed: false },
      { index: 4, phase: "second", direction: "across", blindAllowed: false },
      { index: 5, phase: "second", direction: "right", blindAllowed: true },
    );
  }
  steps.push({
    index: steps.length,
    phase: "courtesy",
    direction: "across",
    blindAllowed: false,
  });
  return steps;
}

export interface PassSelection {
  /** Tiles from the player's own hand (exactly 3, or 0–3 when blind). */
  ownTiles: Tile[];
  /** True if the player chose a blind pass (only on blind-allowed steps). */
  blind: boolean;
}

export interface PassOutcome {
  ok: boolean;
  error?: string;
  /** New hands after the pass, index = seat. Undefined when ok=false. */
  hands?: Tile[][];
}

/** Remove specific tiles from a hand (by identity of key, one at a time). */
function removeTiles(hand: Tile[], toRemove: readonly Tile[]): Tile[] | null {
  const rest = hand.slice();
  for (const t of toRemove) {
    const k = tileKey(t);
    const idx = rest.findIndex((x) => tileKey(x) === k);
    if (idx === -1) return null; // tile not in hand
    rest.splice(idx, 1);
  }
  return rest;
}

/**
 * Execute one simultaneous Charleston pass.
 * All four seats select; tiles move in `direction`; blind passers forward
 * (3 - own) tiles taken unseen from the front of their incoming pass.
 */
export function executePass(
  hands: readonly Tile[][],
  step: CharlestonStep,
  selections: readonly PassSelection[],
  options?: { blindPassAllowed?: boolean },
): PassOutcome {
  const blindPermitted = options?.blindPassAllowed ?? true;
  if (step.phase === "courtesy") {
    return { ok: false, error: "Use executeCourtesy for the courtesy pass." };
  }
  if (selections.length !== 4) {
    return { ok: false, error: "Exactly four selections are required." };
  }

  // Validate every seat's selection first.
  for (const seat of SEATS) {
    const sel = selections[seat]!;
    if (sel.blind && !step.blindAllowed) {
      return { ok: false, error: `Seat ${seat}: blind pass not allowed on this step.` };
    }
    if (sel.blind && !blindPermitted) {
      return { ok: false, error: `Seat ${seat}: blind passes are disabled by table rules.` };
    }
    const n = sel.ownTiles.length;
    if (sel.blind ? n > 3 : n !== 3) {
      return {
        ok: false,
        error: `Seat ${seat}: must pass exactly 3 tiles (0–3 own when blind).`,
      };
    }
    if (sel.ownTiles.some((t) => t.kind === "joker")) {
      return { ok: false, error: `Seat ${seat}: jokers may never be passed.` };
    }
  }

  // Remove own tiles from each hand.
  const stripped: Tile[][] = [];
  for (const seat of SEATS) {
    const rest = removeTiles(hands[seat]!.slice(), selections[seat]!.ownTiles);
    if (!rest) {
      return { ok: false, error: `Seat ${seat}: selected a tile not in hand.` };
    }
    stripped[seat] = rest;
  }

  // Build each seat's outgoing bundle. Blind passers top up from their
  // INCOMING bundle (from the seat that passes TO them), sight unseen.
  // Incoming sender for direction d: the seat whose receiver is me.
  const senderOf = (me: Seat): Seat => ((me + 4 - OFFSET[step.direction as PassDirection]) % 4) as Seat;

  const outgoing: Tile[][] = SEATS.map((s) => selections[s]!.ownTiles.slice());

  // Resolve blind top-ups. A blind passer takes from the sender's outgoing
  // bundle; since all passes are simultaneous, the sender's bundle is their
  // own 3 committed tiles (senders can't themselves be short — a blind
  // passer's shortfall is filled before their bundle moves on).
  // Chain case (multiple blind passers in a ring) is resolved seat by seat
  // in seat order; tiles taken blind are removed from the incoming bundle
  // and appended to the outgoing one, never entering the blind passer's rack.
  for (const seat of SEATS) {
    const sel = selections[seat]!;
    if (!sel.blind) continue;
    const need = 3 - sel.ownTiles.length;
    if (need === 0) continue;
    const from = senderOf(seat);
    const source = outgoing[from]!;
    if (source.length < need) {
      return {
        ok: false,
        error: `Seat ${seat}: blind pass cannot be filled (incoming bundle too small).`,
      };
    }
    // Jokers can never be passed, so an incoming bundle never contains one.
    outgoing[seat]!.push(...source.splice(0, need));
  }

  // Deliver bundles.
  const result: Tile[][] = stripped.map((h) => h.slice());
  for (const seat of SEATS) {
    const to = receiverOf(seat, step.direction as PassDirection);
    result[to]!.push(...outgoing[seat]!);
  }

  // Conservation check: every hand back to 13/14 as it started.
  for (const seat of SEATS) {
    if (result[seat]!.length !== hands[seat]!.length) {
      return { ok: false, error: `Internal error: seat ${seat} tile count changed.` };
    }
  }

  return { ok: true, hands: result };
}

export interface CourtesySelection {
  /** How many tiles this seat WANTS to exchange (0–3). */
  want: number;
  /** Tiles offered; at least `want` valid tiles must be provided. */
  tiles: Tile[];
}

/**
 * Courtesy pass: seats 0↔2 and 1↔3 exchange min(wantA, wantB) tiles.
 * Jokers may not be passed. Selections beyond the agreed count are ignored
 * (the first `count` tiles are used).
 */
export function executeCourtesy(
  hands: readonly Tile[][],
  selections: readonly CourtesySelection[],
): PassOutcome {
  if (selections.length !== 4) {
    return { ok: false, error: "Exactly four selections are required." };
  }
  for (const seat of SEATS) {
    const sel = selections[seat]!;
    if (sel.want < 0 || sel.want > 3) {
      return { ok: false, error: `Seat ${seat}: courtesy count must be 0–3.` };
    }
    if (sel.tiles.some((t) => t.kind === "joker")) {
      return { ok: false, error: `Seat ${seat}: jokers may never be passed.` };
    }
  }

  const pairs: Array<[Seat, Seat]> = [[0, 2], [1, 3]];
  const result: Tile[][] = hands.map((h) => h.slice());

  for (const [a, b] of pairs) {
    const count = Math.min(selections[a]!.want, selections[b]!.want);
    if (count === 0) continue;
    const giveA = selections[a]!.tiles.slice(0, count);
    const giveB = selections[b]!.tiles.slice(0, count);
    if (giveA.length < count || giveB.length < count) {
      return { ok: false, error: `Seats ${a}/${b}: not enough tiles offered for agreed count ${count}.` };
    }
    const restA = removeTiles(result[a]!, giveA);
    const restB = removeTiles(result[b]!, giveB);
    if (!restA || !restB) {
      return { ok: false, error: `Seats ${a}/${b}: offered a tile not in hand.` };
    }
    result[a] = [...restA, ...giveB];
    result[b] = [...restB, ...giveA];
  }

  return { ok: true, hands: result };
}
