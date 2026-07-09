import { describe, it, expect } from "vitest";
import { computePayouts, applyPayouts } from "../src/engine/engine/scoring.js";

describe("scoring (FR-6.1–6.3, corrected NMJL rules)", () => {
  it("won on discard: discarder pays double, others pay face", () => {
    const p = computePayouts({
      handValue: 25, jokerless: false, winnerSeat: 0,
      winType: "discard", discarderSeat: 2,
    });
    // seats: 1 pays 25, 2 pays 50, 3 pays 25 → winner gets 100
    expect(p).toEqual([
      { seat: 0, delta: 100 },
      { seat: 1, delta: -25 },
      { seat: 2, delta: -50 },
      { seat: 3, delta: -25 },
    ]);
  });

  it("self-drawn: everyone pays double", () => {
    const p = computePayouts({
      handValue: 30, jokerless: false, winnerSeat: 1, winType: "self",
    });
    expect(p).toEqual([
      { seat: 0, delta: -60 },
      { seat: 1, delta: 180 },
      { seat: 2, delta: -60 },
      { seat: 3, delta: -60 },
    ]);
  });

  it("jokerless doubles the value BEFORE win-type multipliers", () => {
    const p = computePayouts({
      handValue: 25, jokerless: true, winnerSeat: 3,
      winType: "discard", discarderSeat: 0,
    });
    // base 50: discarder pays 100, others 50 each → winner gets 200
    expect(p.find((x) => x.seat === 0)!.delta).toBe(-100);
    expect(p.find((x) => x.seat === 3)!.delta).toBe(200);
  });

  it("jokerless self-drawn stacks both doubles", () => {
    const p = computePayouts({
      handValue: 50, jokerless: true, winnerSeat: 2, winType: "self",
    });
    // base 100, everyone pays 200 → winner gets 600
    expect(p.find((x) => x.seat === 2)!.delta).toBe(600);
  });

  it("payouts always sum to zero (chips are conserved)", () => {
    const cases = [
      computePayouts({ handValue: 25, jokerless: false, winnerSeat: 0, winType: "self" }),
      computePayouts({ handValue: 30, jokerless: true, winnerSeat: 1, winType: "discard", discarderSeat: 3 }),
      computePayouts({ handValue: 75, jokerless: true, winnerSeat: 2, winType: "self" }),
    ];
    for (const p of cases) {
      expect(p.reduce((s, x) => s + x.delta, 0)).toBe(0);
    }
  });

  it("applyPayouts updates a running score (FR-6.3)", () => {
    const p = computePayouts({
      handValue: 25, jokerless: false, winnerSeat: 0,
      winType: "discard", discarderSeat: 2,
    });
    expect(applyPayouts([0, 0, 0, 0], p)).toEqual([100, -25, -50, -25]);
    // second round accumulates
    expect(applyPayouts([100, -25, -50, -25], p)).toEqual([200, -50, -100, -50]);
  });

  it("throws when discard win is missing a discarder", () => {
    expect(() =>
      computePayouts({ handValue: 25, jokerless: false, winnerSeat: 0, winType: "discard" }),
    ).toThrow(/discarderSeat/);
  });

  it("throws when winner is the discarder", () => {
    expect(() =>
      computePayouts({ handValue: 25, jokerless: false, winnerSeat: 0, winType: "discard", discarderSeat: 0 }),
    ).toThrow(/cannot be the discarder/);
  });
});
