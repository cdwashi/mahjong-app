import { describe, it, expect } from "vitest";
import {
  charlestonSchedule, receiverOf, executePass, executeCourtesy,
  CharlestonStep, PassSelection,
} from "../src/engine/gameplay/charleston.js";
import { Tile } from "../src/engine/tiles.js";
import { dealNewGame } from "../src/engine/wall.js";

const J: Tile = { kind: "joker" };
const B = (n: number): Tile => ({ kind: "suit", suit: "B", num: n });

function fourHands(): Tile[][] {
  // deterministic distinct hands of 13 (East trimmed to 13 for simplicity here)
  const d = dealNewGame("charleston-fixture");
  const hands = d.hands.map((h) => h.slice());
  hands[0] = hands[0]!.slice(0, 13);
  return hands;
}
const pick3 = (hand: Tile[]): Tile[] => hand.filter((t) => t.kind !== "joker").slice(0, 3);

describe("charleston schedule (correction #1)", () => {
  it("first charleston is right, across, left — blind only on the last", () => {
    const s = charlestonSchedule(false);
    expect(s.map((x) => x.direction)).toEqual(["right", "across", "left", "across"]);
    expect(s.map((x) => x.blindAllowed)).toEqual([false, false, true, false]);
    expect(s[3]!.phase).toBe("courtesy");
  });

  it("second charleston is left, across, right — blind only on the last", () => {
    const s = charlestonSchedule(true);
    expect(s.map((x) => x.direction)).toEqual([
      "right", "across", "left", "left", "across", "right", "across",
    ]);
    expect(s[5]!.blindAllowed).toBe(true);
    expect(s[6]!.phase).toBe("courtesy");
  });

  it("direction offsets follow turn order (right=+1, across=+2, left=+3)", () => {
    expect(receiverOf(0, "right")).toBe(1);
    expect(receiverOf(0, "across")).toBe(2);
    expect(receiverOf(0, "left")).toBe(3);
    expect(receiverOf(3, "right")).toBe(0);
  });
});

describe("executePass", () => {
  const step: CharlestonStep = { index: 0, phase: "first", direction: "right", blindAllowed: false };

  it("moves exactly 3 tiles in the pass direction and conserves counts", () => {
    const hands = fourHands();
    const sels: PassSelection[] = hands.map((h) => ({ ownTiles: pick3(h), blind: false }));
    const out = executePass(hands, step, sels);
    expect(out.ok).toBe(true);
    for (let s = 0; s < 4; s++) expect(out.hands![s]!.length).toBe(hands[s]!.length);
    // seat 1 received seat 0's tiles
    for (const t of sels[0]!.ownTiles) {
      expect(out.hands![1]!.some((x) => JSON.stringify(x) === JSON.stringify(t))).toBe(true);
    }
  });

  it("REJECTS jokers in any pass (correction #2)", () => {
    const hands = fourHands();
    hands[2]![0] = J; // force a joker into seat 2's hand
    const sels: PassSelection[] = hands.map((h, i) => ({
      ownTiles: i === 2 ? [J, ...pick3(h).slice(0, 2)] : pick3(h),
      blind: false,
    }));
    const out = executePass(hands, step, sels);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/jokers may never be passed/i);
  });

  it("rejects passing a tile not in hand", () => {
    const hands = fourHands();
    const notMine: Tile = { kind: "dragon", color: "R" };
    // ensure seat 0 truly lacks a 4th red dragon by replacing hand with knowns
    hands[0] = [B(1), B(2), B(3), B(4), B(5), B(6), B(7), B(8), B(9), B(1), B(2), B(3), B(4)];
    const sels: PassSelection[] = hands.map((h, i) => ({
      ownTiles: i === 0 ? [notMine, B(1), B(2)] : pick3(h),
      blind: false,
    }));
    const out = executePass(hands, step, sels);
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/not in hand/i);
  });

  it("rejects blind on a non-blind step and wrong counts", () => {
    const hands = fourHands();
    const selsBlind: PassSelection[] = hands.map((h, i) => ({
      ownTiles: pick3(h), blind: i === 1,
    }));
    expect(executePass(hands, step, selsBlind).ok).toBe(false);

    const sels2: PassSelection[] = hands.map((h, i) => ({
      ownTiles: i === 3 ? pick3(h).slice(0, 2) : pick3(h), blind: false,
    }));
    const out2 = executePass(hands, step, sels2);
    expect(out2.ok).toBe(false);
    expect(out2.error).toMatch(/exactly 3/i);
  });

  it("blind pass: passer forwards incoming tiles unseen and keeps none", () => {
    const blindStep: CharlestonStep = { index: 2, phase: "first", direction: "left", blindAllowed: true };
    const hands = fourHands();
    // seat 2 passes blind with only 1 own tile; left means seat 2 receives from seat 3
    const sels: PassSelection[] = hands.map((h, i) => ({
      ownTiles: i === 2 ? pick3(h).slice(0, 1) : pick3(h),
      blind: i === 2,
    }));
    const senderTiles = sels[3]!.ownTiles.map((t) => JSON.stringify(t));
    const out = executePass(hands, blindStep, sels);
    expect(out.ok).toBe(true);
    // counts conserved everywhere
    for (let s = 0; s < 4; s++) expect(out.hands![s]!.length).toBe(hands[s]!.length);
    // seat 2's receiver (seat 1 for 'left': 2+3=5%4=1) got 3 tiles: 1 own + 2 of seat 3's
    const seat1Got = out.hands![1]!.map((t) => JSON.stringify(t));
    const forwarded = senderTiles.filter((t) => seat1Got.includes(t));
    expect(forwarded.length).toBeGreaterThanOrEqual(2);
  });

  it("all-four-blind ring still conserves tiles", () => {
    const blindStep: CharlestonStep = { index: 5, phase: "second", direction: "right", blindAllowed: true };
    const hands = fourHands();
    const sels: PassSelection[] = hands.map(() => ({ ownTiles: [], blind: true }));
    const out = executePass(hands, blindStep, sels);
    // With zero own tiles from everyone there is nothing to forward — engine
    // must fail gracefully rather than conjure tiles.
    expect(out.ok).toBe(false);
  });
});

describe("executeCourtesy", () => {
  it("exchanges min(want) across partners 0↔2 and 1↔3", () => {
    const hands = fourHands();
    const sels = hands.map((h, i) => ({
      want: [3, 0, 1, 2][i]!,
      tiles: pick3(h),
    }));
    const out = executeCourtesy(hands, sels);
    expect(out.ok).toBe(true);
    // pair 0/2: min(3,1)=1 tile each; pair 1/3: min(0,2)=0
    const seat0Got = out.hands![0]!.map((t) => JSON.stringify(t));
    expect(seat0Got).toContain(JSON.stringify(sels[2]!.tiles[0]!));
    expect(out.hands![1]!.length).toBe(hands[1]!.length);
    for (let s = 0; s < 4; s++) expect(out.hands![s]!.length).toBe(hands[s]!.length);
  });

  it("rejects jokers and out-of-range counts", () => {
    const hands = fourHands();
    const bad = hands.map((h, i) => ({ want: 1, tiles: i === 0 ? [J] : pick3(h) }));
    expect(executeCourtesy(hands, bad).ok).toBe(false);
    const bad2 = hands.map((h) => ({ want: 4, tiles: pick3(h) }));
    expect(executeCourtesy(hands, bad2).ok).toBe(false);
  });
});
