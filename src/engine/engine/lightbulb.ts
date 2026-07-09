/**
 * engine/lightbulb.ts — The Lightbulb (PRD §7.3, FR-7.x).
 *
 * Given a player's visible information ONLY (own rack, all exposures, the
 * discard pile), the Lightbulb evaluates every hand on the card and
 * recommends the best pursuit, weighted by the statistical probability of
 * actually completing it before the wall runs out.
 *
 * For each hand x interpretation (suit binding x run offset x like number):
 *   1. Exposures LOCK groups: every exposed group must map one-to-one onto
 *      a matching requirement, or the interpretation is impossible.
 *      Concealed hands are impossible once any exposure exists.
 *   2. Rack naturals fill requirements; rack jokers fill remaining gaps in
 *      groups of 3+ (never pairs/singles).
 *   3. What's still missing must come from future draws. Completion
 *      probability multiplies per-need hypergeometric tail probabilities:
 *      P(draw >= r copies of a tile with `a` copies unseen, in D draws from
 *      U unseen tiles). Unseen jokers are allocated greedily to the largest
 *      joker-eligible shortfalls, each usable once.
 *
 * DOCUMENTED ESTIMATE: needs are treated as independent (they compete for
 * the same D draws in reality) and tiles acquired by claiming discards are
 * not modeled. The numbers are decision-grade rankings, not exact odds —
 * exactly what a strategy assistant needs. All math is deterministic.
 */

import { Tile, TileKey, countTiles, buildTileSet, tileKey } from "../tiles";
import { Card, CardHand, GROUP_SIZE } from "../card/schema";
import { enumerateInterpretations, Requirement } from "./matcher";
import { Exposure, GamePlayState } from "../gameplay/turns";

/* ---------------- hypergeometric ---------------- */

const lnFactCache: number[] = [0, 0];
function lnFact(n: number): number {
  for (let i = lnFactCache.length; i <= n; i++) {
    lnFactCache[i] = lnFactCache[i - 1]! + Math.log(i);
  }
  return lnFactCache[n]!;
}
function lnChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  return lnFact(n) - lnFact(k) - lnFact(n - k);
}

/**
 * P(X >= r) where X ~ Hypergeometric(population U, successes a, draws D).
 * Exact computation; population sizes here are <= 152.
 */
export function pAtLeast(U: number, a: number, D: number, r: number): number {
  if (r <= 0) return 1;
  if (a < r || D < r || U <= 0) return 0;
  D = Math.min(D, U);
  let p = 0;
  const kMax = Math.min(a, D);
  for (let k = r; k <= kMax; k++) {
    p += Math.exp(lnChoose(a, k) + lnChoose(U - a, D - k) - lnChoose(U, D));
  }
  return Math.min(1, Math.max(0, p));
}

/* ---------------- unseen tiles ---------------- */

/**
 * Everything the given seat CANNOT see: full set minus own rack, minus all
 * exposures, minus settled discards, minus any pending discard. Other
 * players' racks and the wall remain unseen — as they should.
 */
export function computeUnseen(state: GamePlayState, seat: number): Map<TileKey, number> {
  const unseen = countTiles(buildTileSet());
  const subtract = (tiles: readonly Tile[]) => {
    for (const t of tiles) {
      const k = tileKey(t);
      unseen.set(k, Math.max(0, (unseen.get(k) ?? 0) - 1));
    }
  };
  subtract(state.racks[seat]!);
  for (const exp of state.exposures) subtract(exp.flatMap((e) => e.tiles));
  subtract(state.discardPile);
  if (state.pending) subtract([state.pending.tile]);
  return unseen;
}

/* ---------------- evaluation ---------------- */

export interface Need {
  key: TileKey;
  missing: number;
  jokerEligible: boolean;
}

export interface HandEvaluation {
  handId: string;
  name: string;
  category: string;
  value: number;
  possible: boolean;
  /** Tiles still missing after rack naturals + rack jokers. */
  tilesNeeded: number;
  /** Estimated completion probability (0 when impossible). */
  probability: number;
  /** probability x hand value — an expected-value tiebreaker. */
  expectedValue: number;
  needs: Need[];
  /** Keys of rack tiles that contribute to the best interpretation. */
  keepKeys: TileKey[];
}

export interface LightbulbContext {
  unseen: Map<TileKey, number>;
  /** Draws this seat can still expect (≈ ceil(wall / live players)). */
  drawsRemaining: number;
}

/** Evaluate ONE hand against a rack + exposures. */
export function evaluateHand(
  rack: readonly Tile[],
  exposures: readonly Exposure[],
  hand: CardHand,
  ctx: LightbulbContext,
): HandEvaluation {
  const impossible = (): HandEvaluation => ({
    handId: hand.id, name: hand.name, category: hand.category, value: hand.value,
    possible: false, tilesNeeded: Infinity, probability: 0, expectedValue: 0,
    needs: [], keepKeys: [],
  });

  if (hand.concealed && exposures.length > 0) return impossible();

  const rackCounts = countTiles(rack);
  const rackJokers = rackCounts.get("JK") ?? 0;
  rackCounts.delete("JK");
  const U = [...ctx.unseen.values()].reduce((s, v) => s + v, 0);
  const jokersUnseen = ctx.unseen.get("JK") ?? 0;

  let best: HandEvaluation | null = null;

  for (const interp of enumerateInterpretations(hand)) {
    // 1. Lock exposures onto requirements (one-to-one).
    const reqs: Requirement[] = interp.reqs.map((r) => ({ ...r, options: r.options.slice() }));
    const used = new Set<number>();
    let ok = true;
    for (const exp of exposures) {
      const size = GROUP_SIZE[exp.kind];
      const idx = reqs.findIndex(
        (r, i) => !used.has(i) && r.count === size && r.options.includes(exp.tileKey),
      );
      if (idx === -1) { ok = false; break; }
      used.add(idx);
    }
    if (!ok) continue;

    // 2. Fill remaining requirements from rack naturals, then rack jokers.
    const counts = new Map(rackCounts);
    const needs: Need[] = [];
    const keep = new Map<TileKey, number>();
    let jokersLeft = rackJokers;
    const open = reqs.filter((_, i) => !used.has(i));
    // Most-constrained first: single-option, joker-ineligible requirements.
    open.sort((a, b) =>
      (a.options.length - b.options.length) || Number(a.allowJokers) - Number(b.allowJokers));

    for (const r of open) {
      // pick the option with the most naturals in rack, tiebreak most unseen
      let bestOpt = r.options[0]!;
      let bestScore = -1;
      for (const opt of r.options) {
        const score = (counts.get(opt) ?? 0) * 100 + (ctx.unseen.get(opt) ?? 0);
        if (score > bestScore) { bestScore = score; bestOpt = opt; }
      }
      const have = counts.get(bestOpt) ?? 0;
      const naturals = Math.min(have, r.count);
      counts.set(bestOpt, have - naturals);
      if (naturals > 0) keep.set(bestOpt, (keep.get(bestOpt) ?? 0) + naturals);
      let missing = r.count - naturals;
      if (missing > 0 && r.allowJokers && jokersLeft > 0) {
        const use = Math.min(jokersLeft, missing);
        jokersLeft -= use;
        missing -= use;
      }
      if (missing > 0) needs.push({ key: bestOpt, missing, jokerEligible: r.allowJokers });
    }

    const tilesNeeded = needs.reduce((s, n) => s + n.missing, 0);

    // 3. Probability: hypergeometric per need; unseen jokers allocated
    //    greedily (largest joker-eligible shortfall first), each once.
    let jokerPool = jokersUnseen;
    const sorted = needs.slice().sort((a, b) => b.missing - a.missing);
    let probability = 1;
    for (const n of sorted) {
      let avail = ctx.unseen.get(n.key) ?? 0;
      if (n.jokerEligible && jokerPool > 0) {
        const grant = Math.min(jokerPool, n.missing);
        avail += grant;
        jokerPool -= grant;
      }
      probability *= pAtLeast(U, avail, ctx.drawsRemaining, n.missing);
      if (probability === 0) break;
    }

    const keepKeys: TileKey[] = [];
    for (const [k, v] of keep) for (let i = 0; i < v; i++) keepKeys.push(k);
    for (let i = 0; i < rackJokers - jokersLeft; i++) keepKeys.push("JK");
    // jokers always worth keeping even if unallocated
    for (let i = 0; i < jokersLeft; i++) keepKeys.push("JK");

    const evaln: HandEvaluation = {
      handId: hand.id, name: hand.name, category: hand.category, value: hand.value,
      possible: true, tilesNeeded, probability,
      expectedValue: probability * hand.value, needs, keepKeys,
    };
    if (!best || evaln.probability > best.probability ||
        (evaln.probability === best.probability && evaln.tilesNeeded < best.tilesNeeded)) {
      best = evaln;
    }
  }

  return best ?? impossible();
}

export interface LightbulbRecommendation {
  /** All hands, ranked best-first (probability, then expected value). */
  ranked: HandEvaluation[];
  top: HandEvaluation | null;
  /**
   * Rack tiles NOT contributing to the top hand — discard candidates,
   * least-useful first (useful = contributes to any of the top 3 hands).
   */
  discardCandidates: Tile[];
}

/** Full Lightbulb pass: rank every card hand for this seat. */
export function lightbulb(
  state: GamePlayState,
  seat: number,
  card: Card,
): LightbulbRecommendation {
  const rack = state.racks[seat]!;
  const exposures = state.exposures[seat]!;
  const unseen = computeUnseen(state, seat);
  const livePlayers = 4 - state.deadSeats.length;
  const drawsRemaining = Math.max(1, Math.ceil(state.wall.length / Math.max(1, livePlayers)));
  const ctx: LightbulbContext = { unseen, drawsRemaining };

  const ranked = card.hands
    .map((h) => evaluateHand(rack, exposures, h, ctx))
    .sort((a, b) =>
      b.probability - a.probability ||
      b.expectedValue - a.expectedValue ||
      a.tilesNeeded - b.tilesNeeded);

  const top = ranked[0]?.possible ? ranked[0]! : null;

  // Rank-weighted utility: the TOP hand dominates (weight 4); the #2 and
  // #3 hands (weights 2 and 1) only break ties. Without weighting, a junk
  // tile serving a longshot hand ties with a tile the top hand needs.
  const topN = ranked.slice(0, 3).filter((e) => e.possible);
  const WEIGHTS = [4, 2, 1];
  const utility = (t: Tile): number => {
    const k = tileKey(t);
    if (k === "JK") return 1000; // never suggest discarding a joker
    return topN.reduce(
      (s, e, i) => s + (e.keepKeys.includes(k) ? WEIGHTS[i]! : 0), 0);
  };
  const discardCandidates = rack.slice().sort((a, b) => utility(a) - utility(b));

  return { ranked, top, discardCandidates };
}
