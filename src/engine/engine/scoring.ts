/**
 * engine/scoring.ts — Payouts (FR-6.1–6.3, per our PRD correction #5).
 *
 * Corrected NMJL scoring rules:
 *   - Base value comes from the card hand.
 *   - Jokerless: a winning hand using NO jokers doubles the value.
 *     (The old PRD's "undisclosed Joker" was not a real NMJL concept.)
 *   - Won on a discard: the discarder pays DOUBLE the (possibly
 *     jokerless-doubled) value; the other two players pay it once.
 *   - Self-drawn Mahj: ALL three players pay double.
 *   - Wall game (washout): nobody pays.
 */

import { Seat, SEATS } from "../wall";

export interface WinContext {
  /** Card value of the winning hand (e.g. 25/30/50). */
  handValue: number;
  /** True if the winning 14 used zero jokers. */
  jokerless: boolean;
  winnerSeat: Seat;
  /** "self" = drawn from the wall; "discard" = claimed from a discarder. */
  winType: "self" | "discard";
  /** Required when winType is "discard". */
  discarderSeat?: Seat;
}

export interface Payout {
  seat: Seat;
  /** Positive = receives chips, negative = pays chips. Sums to zero. */
  delta: number;
}

export function computePayouts(ctx: WinContext): Payout[] {
  const base = ctx.handValue * (ctx.jokerless ? 2 : 1);

  if (ctx.winType === "discard") {
    if (ctx.discarderSeat === undefined) {
      throw new Error("discarderSeat is required when winType is 'discard'.");
    }
    if (ctx.discarderSeat === ctx.winnerSeat) {
      throw new Error("Winner cannot be the discarder.");
    }
  }

  const payouts: Payout[] = [];
  let winnerGets = 0;

  for (const seat of SEATS) {
    if (seat === ctx.winnerSeat) continue;
    const pays =
      ctx.winType === "self"
        ? base * 2 // self-drawn: everyone pays double
        : seat === ctx.discarderSeat
          ? base * 2 // discarder pays double
          : base; // others pay face value
    payouts.push({ seat, delta: -pays });
    winnerGets += pays;
  }
  payouts.push({ seat: ctx.winnerSeat, delta: winnerGets });
  payouts.sort((a, b) => a.seat - b.seat);
  return payouts;
}

/** Convenience: apply payouts to a running score array (index = seat). */
export function applyPayouts(scores: number[], payouts: Payout[]): number[] {
  const next = scores.slice();
  for (const p of payouts) next[p.seat] = (next[p.seat] ?? 0) + p.delta;
  return next;
}
