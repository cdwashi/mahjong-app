import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { Tile, Suit } from "../src/engine/tiles.js";
import { pAtLeast, computeUnseen, evaluateHand, lightbulb } from "../src/engine/engine/lightbulb.js";
import { aiChooseDiscard, aiConsiderClaim, runAiGame } from "../src/engine/ai/opponent.js";
import { startPlay, discard, GamePlayState } from "../src/engine/gameplay/turns.js";
import { getPracticeCard, loadCard, makeRng } from "../src/engine/index.js";
import { Deal } from "../src/engine/wall.js";

const card = getPracticeCard();
const realCard = loadCard(JSON.parse(fs.readFileSync("data/nmjl-card-2026.json", "utf8")));

const B = (n: number): Tile => ({ kind: "suit", suit: "B", num: n });
const S = (suit: Suit, n: number): Tile => ({ kind: "suit", suit, num: n });
const W = (d: "N"|"E"|"W"|"S"): Tile => ({ kind: "wind", dir: d });
const FL: Tile = { kind: "flower" };
const rigged = (racks: Tile[][], wall: Tile[]): Deal =>
  ({ seed: "rig", hands: racks.map((r) => r.slice()), wall: wall.slice() });
const junk13 = (): Tile[] => [
  S("B",1),S("B",2),S("B",3),S("C",4),S("C",5),S("C",6),
  S("D",7),S("D",8),S("D",9),W("N"),W("E"),W("S"),FL,
];
/** One tile away from pr-even-1 (222 4444 666 8888 Bams): missing a B8. */
const oneAway13 = (): Tile[] =>
  [B(2),B(2),B(2),B(4),B(4),B(4),B(4),B(6),B(6),B(6),B(8),B(8),B(8)];

describe("hypergeometric pAtLeast", () => {
  it("matches the exact closed form for P(>=1)", () => {
    // U=10, a=4, D=3: P(>=1) = 1 - C(6,3)/C(10,3) = 1 - 20/120
    expect(pAtLeast(10, 4, 3, 1)).toBeCloseTo(1 - 20 / 120, 12);
  });
  it("boundary behavior", () => {
    expect(pAtLeast(50, 0, 10, 1)).toBe(0);   // none available
    expect(pAtLeast(50, 4, 0, 1)).toBe(0);    // no draws
    expect(pAtLeast(50, 4, 10, 0)).toBe(1);   // need nothing
    expect(pAtLeast(10, 10, 10, 10)).toBeCloseTo(1, 12); // draw everything
  });
  it("is monotone in draws and availability", () => {
    expect(pAtLeast(80, 4, 30, 1)).toBeGreaterThan(pAtLeast(80, 4, 10, 1));
    expect(pAtLeast(80, 8, 20, 1)).toBeGreaterThan(pAtLeast(80, 4, 20, 1));
  });
});

describe("lightbulb evaluation", () => {
  function playState(rack: Tile[]): GamePlayState {
    return startPlay(rigged([rack.length === 14 ? rack : [...rack, W("W")],
      junk13(), junk13(), junk13()], Array(40).fill(B(9)).map(() => B(9))));
  }

  it("ranks the one-away hand on top with tilesNeeded 1", () => {
    const s = playState(oneAway13()); // + W filler = 14
    const rec = lightbulb(s, 0, card);
    expect(rec.top).not.toBeNull();
    expect(rec.top!.handId).toBe("pr-even-1");
    expect(rec.top!.tilesNeeded).toBe(1);
    expect(rec.top!.probability).toBeGreaterThan(0);
    expect(rec.top!.probability).toBeLessThanOrEqual(1);
  });

  it("closer hands score higher probability (monotonicity)", () => {
    const s1 = playState(oneAway13());
    const rack2 = [...oneAway13()];
    rack2[12] = W("N"); rack2[11] = W("E"); // now two away
    const s2 = playState(rack2);
    const p1 = lightbulb(s1, 0, card).ranked.find((e) => e.handId === "pr-even-1")!;
    const p2 = lightbulb(s2, 0, card).ranked.find((e) => e.handId === "pr-even-1")!;
    expect(p2.tilesNeeded).toBeGreaterThan(p1.tilesNeeded);
    expect(p1.probability).toBeGreaterThan(p2.probability);
  });

  it("discard candidates put the junk wind first, never the joker", () => {
    // 12 structure tiles + 1 joker (13) — playState appends the junk W wind.
    const rack = [...oneAway13().slice(0, 12), { kind: "joker" } as Tile];
    const s = playState(rack);
    const rec = lightbulb(s, 0, card);
    const firstKey = rec.discardCandidates[0]!;
    expect(firstKey.kind).not.toBe("joker");
    expect(["wind"]).toContain(firstKey.kind); // the filler W wind is least useful
    expect(rec.discardCandidates[rec.discardCandidates.length - 1]!.kind).toBe("joker");
  });

  it("concealed hands become impossible once an exposure exists", () => {
    const s = playState(junk13().concat([W("W")]));
    const withExp: GamePlayState = {
      ...s,
      exposures: [[{ kind: "pung", tileKey: "B1", tiles: [B(1), B(1), B(1)] }], [], [], []],
    };
    const unseen = computeUnseen(withExp, 0);
    const e = evaluateHand(withExp.racks[0]!, withExp.exposures[0]!,
      card.hands.find((h) => h.id === "pr-sp-1")!, { unseen, drawsRemaining: 20 });
    expect(e.possible).toBe(false);
    expect(e.probability).toBe(0);
  });

  it("exposures LOCK interpretations: a kong of 8B keeps pr-even-1 alive, kills pr-odd-1", () => {
    const rack10 = [B(2),B(2),B(2),B(4),B(4),B(4),B(4),B(6),B(6),B(6)];
    const s = playState([...junk13(), W("W")]);
    const st: GamePlayState = {
      ...s,
      racks: [rack10, s.racks[1]!, s.racks[2]!, s.racks[3]!],
      exposures: [[{ kind: "kong", tileKey: "B8", tiles: [B(8),B(8),B(8),B(8)] }], [], [], []],
    };
    const unseen = computeUnseen(st, 0);
    const ctx = { unseen, drawsRemaining: 20 };
    const even = evaluateHand(st.racks[0]!, st.exposures[0]!,
      card.hands.find((h) => h.id === "pr-even-1")!, ctx);
    const odd = evaluateHand(st.racks[0]!, st.exposures[0]!,
      card.hands.find((h) => h.id === "pr-odd-1")!, ctx);
    expect(even.possible).toBe(true);
    expect(even.tilesNeeded).toBe(0); // complete: rack 10 + kong 4 = 14
    expect(odd.possible).toBe(false); // no kong-of-8 requirement fits
  });

  it("computeUnseen subtracts own rack, exposures, discards, pending", () => {
    const s = playState([...junk13(), W("W")]);
    const u = computeUnseen(s, 0);
    const total = [...u.values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(152 - 14); // only own rack visible at game start
    expect(u.get("JK")).toBe(8);
  });
});

describe("AI decisions", () => {
  it("discards a junk tile, keeps the one-away structure", () => {
    const deal = rigged([[...oneAway13(), W("W")], junk13(), junk13(), junk13()],
      Array(20).fill(0).map(() => B(9)));
    const s = startPlay(deal);
    const t = aiChooseDiscard(s, 0, card, makeRng("t"));
    expect(t.kind).toBe("wind"); // never one of the pr-even-1 tiles
  });

  it("claims Mahj on the winning discard", () => {
    const deal = rigged([[...junk13(), B(8)], junk13(), junk13(), oneAway13()],
      [B(9), B(9)]);
    let s = startPlay(deal);
    s = discard(s, 0, B(8)).state!;
    const c = aiConsiderClaim(s, 3, card);
    expect(c).not.toBeNull();
    expect(c!.type).toBe("mahj");
  });

  it("is deterministic per seed", () => {
    const a = runAiGame("det-1", card);
    const b = runAiGame("det-1", card);
    expect(a.turns).toBe(b.turns);
    expect(a.state.result).toEqual(b.state.result);
    const c = runAiGame("det-2", card);
    expect([a.turns === c.turns, JSON.stringify(a.state.result) === JSON.stringify(c.state.result)])
      .toContain(false);
  });
});

describe("AI-vs-AI soak on the REAL 2026 card", () => {
  it("20 seeded games all terminate legally with conserved chips and tiles", () => {
    let mahjs = 0;
    for (let i = 0; i < 20; i++) {
      const r = runAiGame(`soak-${i}`, realCard);
      expect(r.state.phase).toBe("finished");
      expect(r.turns).toBeLessThan(400);
      const res = r.state.result!;
      expect(["mahj", "wall_game"]).toContain(res.kind);
      if (res.kind === "mahj") {
        mahjs++;
        const sum = res.payouts!.reduce((s, p) => s + p.delta, 0);
        expect(sum).toBe(0);
        expect(r.state.deadSeats).not.toContain(res.winner);
      }
      // tile conservation: racks + exposures + discards + wall (+pending) = 152
      const count =
        r.state.racks.flat().length +
        r.state.exposures.flat().reduce((s, e) => s + e.tiles.length, 0) +
        r.state.discardPile.length +
        r.state.wall.length +
        (r.state.pending ? 1 : 0);
      expect(count).toBe(152);
    }
    // Sanity: with a real 61-hand card, SOME games should end in Mahj.
    expect(mahjs).toBeGreaterThan(0);
  }, 120000);
});
