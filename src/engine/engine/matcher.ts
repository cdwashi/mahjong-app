/**
 * engine/matcher.ts — Does a 14-tile configuration match a card hand?
 * (FR-5.2, FR-5.3, FR-5.5, joker rules from FR-4.3.)
 *
 * How it works, in hardware terms: each card hand is a template with
 * free variables — which real suit each abstract slot binds to, the run
 * offset (consecutive hands), and the chosen number (like-number hands).
 * We enumerate the small variable space (≤ 6 suit bindings × ≤ 9
 * offsets/numbers), resolve the template into concrete tile
 * requirements, then check the player's tile multiset against them with
 * a joker budget. Total search is tiny (< ~60 combinations per hand).
 *
 * Joker rules enforced here:
 *   - Jokers substitute ONLY in groups of 3+ (pung/kong/quint/sextet).
 *   - Never in a pair or a single.
 *   - Soap-as-zero ("0") is a specific tile (the Soap dragon); as a
 *     single it must be natural, in a pung+ jokers are fine.
 */

import { Tile, TileKey, countTiles, DRAGON_FOR_SUIT, Suit, SUITS, WINDS } from "../tiles";
import { Card, CardHand, CardGroup, GROUP_SIZE, SuitSlot } from "../card/schema";

/** A resolved requirement: `count` tiles, each one of `options` keys. */
export interface Requirement {
  count: number;
  /** Alternative tile keys this group may be built from (e.g. any wind). */
  options: TileKey[];
  allowJokers: boolean;
}

export interface GroupFill {
  /** The concrete tile this group resolved to (e.g. "B5", "DR", "FL"). */
  tileKey: TileKey;
  naturals: number;
  jokers: number;
  kind: CardGroup["kind"];
}

export interface MatchResult {
  handId: string;
  /** Which real suit each used slot bound to. */
  suitBinding: Partial<Record<SuitSlot, Suit>>;
  /** For consecutiveRun hands: how far the printed numbers shifted. */
  runOffset: number;
  /** For likeNumbers hands: the number chosen. */
  likeNumber: number | null;
  jokersUsed: number;
  groups: GroupFill[];
}

/** All permutations of the three suits assigned to the slots a hand uses. */
export function suitBindings(usedSlots: SuitSlot[]): Array<Partial<Record<SuitSlot, Suit>>> {
  if (usedSlots.length === 0) return [{}];
  const out: Array<Partial<Record<SuitSlot, Suit>>> = [];
  const pick = (i: number, taken: Set<Suit>, acc: Partial<Record<SuitSlot, Suit>>) => {
    if (i === usedSlots.length) {
      out.push({ ...acc });
      return;
    }
    for (const s of SUITS) {
      if (taken.has(s)) continue; // different slots = different suits
      taken.add(s);
      acc[usedSlots[i]!] = s;
      pick(i + 1, taken, acc);
      taken.delete(s);
    }
  };
  pick(0, new Set(), {});
  return out;
}

/** Number tiles printed on the hand (for run-offset range). */
function printedNumbers(hand: CardHand): number[] {
  return hand.groups
    .filter((g) => /^[1-9]$/.test(g.tile))
    .map((g) => Number(g.tile));
}

/**
 * Resolve a hand's groups into concrete requirements for one choice of
 * (suit binding, run offset, like number).
 */
export function resolveGroups(
  hand: CardHand,
  binding: Partial<Record<SuitSlot, Suit>>,
  runOffset: number,
  likeNumber: number | null,
): Requirement[] | null {
  const reqs: Requirement[] = [];
  for (const g of hand.groups) {
    const n = GROUP_SIZE[g.kind];
    const allowJokers = n >= 3;
    let options: TileKey[];

    if (/^[1-9]$/.test(g.tile)) {
      const suit = binding[g.suit as SuitSlot];
      if (!suit) return null;
      let num = Number(g.tile);
      if (hand.flags.likeNumbers && likeNumber !== null) num = likeNumber;
      else num += runOffset;
      if (num < 1 || num > 9) return null;
      options = [`${suit}${num}`];
    } else if (g.tile === "DM") {
      const suit = binding[g.suit as SuitSlot];
      if (!suit) return null;
      options = [`D${DRAGON_FOR_SUIT[suit]}`];
    } else if (g.tile === "0") {
      options = ["D0"]; // Soap standing in for zero
    } else if (g.tile === "F") {
      options = ["FL"];
    } else if (g.tile === "AW") {
      options = WINDS.map((d) => `W${d}`);
    } else if (g.tile === "AD") {
      options = ["DR", "DG", "D0"];
    } else if (["N", "E", "W", "S"].includes(g.tile)) {
      options = [`W${g.tile}`];
    } else if (["DR", "DG", "D0"].includes(g.tile)) {
      options = [g.tile];
    } else {
      return null; // unknown tile code (validator should have caught it)
    }
    reqs.push({ count: n, options, allowJokers });
  }
  return reqs;
}

/**
 * Try to satisfy all requirements from the tile multiset + joker budget.
 * DFS with backtracking over the (rare) multi-option groups (AW/AD).
 * Requirements are processed most-constrained-first.
 */
function satisfy(
  reqs: Requirement[],
  counts: Map<TileKey, number>,
  jokers: number,
  hand: CardHand,
): GroupFill[] | null {
  // Order: single-option and no-joker groups first (most constrained).
  const order = reqs
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ca = (a.r.options.length > 1 ? 10 : 0) + (a.r.allowJokers ? 1 : 0);
      const cb = (b.r.options.length > 1 ? 10 : 0) + (b.r.allowJokers ? 1 : 0);
      return ca - cb;
    });

  const fills: (GroupFill | null)[] = reqs.map(() => null);

  const dfs = (k: number, jk: number): boolean => {
    if (k === order.length) return true;
    const { r, i } = order[k]!;
    for (const key of r.options) {
      const have = counts.get(key) ?? 0;
      const naturals = Math.min(have, r.count);
      const need = r.count - naturals;
      if (need > 0 && !r.allowJokers) continue;
      if (need > jk) continue;
      counts.set(key, have - naturals);
      fills[i] = { tileKey: key, naturals, jokers: need, kind: hand.groups[i]!.kind };
      if (dfs(k + 1, jk - need)) return true;
      counts.set(key, have);
      fills[i] = null;
    }
    return false;
  };

  return dfs(0, jokers) ? (fills as GroupFill[]) : null;
}

/**
 * Match exactly 14 tiles against one card hand.
 * Returns the first valid interpretation found, or null.
 */
export function matchHand(tiles: readonly Tile[], hand: CardHand): MatchResult | null {
  if (tiles.length !== 14) return null;

  const baseCounts = countTiles(tiles);
  const jokers = baseCounts.get("JK") ?? 0;
  baseCounts.delete("JK");

  const usedSlots = [...new Set(
    hand.groups.map((g) => g.suit).filter((s): s is SuitSlot => s != null),
  )].sort() as SuitSlot[];

  // Enumerate run offsets / like numbers.
  let offsets: number[] = [0];
  let likeNums: (number | null)[] = [null];
  if (hand.flags.consecutiveRun) {
    const nums = printedNumbers(hand);
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    offsets = [];
    for (let off = 1 - lo; off <= 9 - hi; off++) offsets.push(off);
  }
  if (hand.flags.likeNumbers) {
    likeNums = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  }

  for (const binding of suitBindings(usedSlots)) {
    for (const off of offsets) {
      for (const ln of likeNums) {
        const reqs = resolveGroups(hand, binding, off, ln);
        if (!reqs) continue;
        // Cheap pre-check: total requirement is 14 by construction.
        const counts = new Map(baseCounts);
        const fills = satisfy(reqs, counts, jokers, hand);
        if (fills) {
          // Every non-joker tile must be consumed (no leftovers).
          let leftover = 0;
          for (const v of counts.values()) leftover += v;
          const jokersUsed = fills.reduce((s, f) => s + f.jokers, 0);
          if (leftover === 0 && jokersUsed === jokers) {
            return {
              handId: hand.id,
              suitBinding: binding,
              runOffset: off,
              likeNumber: ln,
              jokersUsed,
              groups: fills,
            };
          }
        }
      }
    }
  }
  return null;
}

/** Match against every hand on the card; returns all hands that fit. */
export function matchCard(tiles: readonly Tile[], card: Card): MatchResult[] {
  const out: MatchResult[] = [];
  for (const hand of card.hands) {
    const m = matchHand(tiles, hand);
    if (m) out.push(m);
  }
  return out;
}

export interface MahjContext {
  /** Number of exposures the player made during play (claims/declarations). */
  exposureCount: number;
  /** True if the 14th tile arrived as a claimed discard for Mahj. */
  wonOnDiscard: boolean;
}

export interface MahjValidation {
  valid: boolean;
  match: MatchResult | null;
  reason?: string;
}

/**
 * Full Mahj declaration check (FR-5.2/FR-5.4 + concealed rule FR-4.5):
 * the 14 tiles must match, and a concealed hand must have made no
 * exposures during play (the final Mahj tile may be a claimed discard).
 */
export function validateMahj(
  tiles: readonly Tile[],
  hand: CardHand,
  ctx: MahjContext,
): MahjValidation {
  const match = matchHand(tiles, hand);
  if (!match) {
    return { valid: false, match: null, reason: "Tiles do not match this hand." };
  }
  if (hand.concealed && ctx.exposureCount > 0) {
    return {
      valid: false,
      match,
      reason: "Concealed hand: no exposures are allowed before the Mahj tile.",
    };
  }
  return { valid: true, match };
}


export interface Interpretation {
  binding: Partial<Record<SuitSlot, Suit>>;
  runOffset: number;
  likeNumber: number | null;
  reqs: Requirement[];
}

/**
 * Enumerate every concrete interpretation of a card hand: each choice of
 * suit binding x run offset x like number, resolved into requirements.
 * Used by the exact matcher above and by the Lightbulb's partial matcher.
 */
export function enumerateInterpretations(hand: CardHand): Interpretation[] {
  const usedSlots = [...new Set(
    hand.groups.map((g) => g.suit).filter((s): s is SuitSlot => s != null),
  )].sort() as SuitSlot[];

  let offsets: number[] = [0];
  let likeNums: (number | null)[] = [null];
  if (hand.flags.consecutiveRun) {
    const nums = hand.groups.filter((g) => /^[1-9]$/.test(g.tile)).map((g) => Number(g.tile));
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    offsets = [];
    for (let off = 1 - lo; off <= 9 - hi; off++) offsets.push(off);
  }
  if (hand.flags.likeNumbers) likeNums = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  const out: Interpretation[] = [];
  for (const binding of suitBindings(usedSlots)) {
    for (const runOffset of offsets) {
      for (const likeNumber of likeNums) {
        const reqs = resolveGroups(hand, binding, runOffset, likeNumber);
        if (reqs) out.push({ binding, runOffset, likeNumber, reqs });
      }
    }
  }
  return out;
}
