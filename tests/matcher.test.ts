import { describe, it, expect } from "vitest";
import { Tile, Suit, WindDir, DragonColor } from "../src/engine/tiles.js";
import { matchHand, matchCard, validateMahj } from "../src/engine/engine/matcher.js";
import { getPracticeCard } from "../src/engine/index.js";
import { CardHand } from "../src/engine/card/schema.js";

/* ---------- tiny tile-building DSL for readable tests ----------
   "B5x3" = three 5 Bams, "C2" = one 2 Crak, "WN x2", "DR", "D0",
   "FL x4", "JK x2". */
function T(spec: string): Tile[] {
  const out: Tile[] = [];
  for (const part of spec.split(/\s+/).filter(Boolean)) {
    const m = part.match(/^([A-Z0-9]+?)(?:x(\d+))?$/);
    if (!m) throw new Error("bad spec: " + part);
    const code = m[1]!;
    const n = m[2] ? Number(m[2]) : 1;
    for (let i = 0; i < n; i++) out.push(decode(code));
  }
  return out;
}
function decode(code: string): Tile {
  if (/^[BCD][1-9]$/.test(code))
    return { kind: "suit", suit: code[0] as Suit, num: Number(code[1]) };
  if (/^W[NEWS]$/.test(code)) return { kind: "wind", dir: code[1] as WindDir };
  if (/^D[RG0]$/.test(code)) return { kind: "dragon", color: code[1] as DragonColor };
  if (code === "FL") return { kind: "flower" };
  if (code === "JK") return { kind: "joker" };
  throw new Error("bad tile code: " + code);
}

const card = getPracticeCard();
const hand = (id: string): CardHand => {
  const h = card.hands.find((x) => x.id === id);
  if (!h) throw new Error("no hand " + id);
  return h;
};

describe("matcher — positive matches for every practice hand (FR-5.2/5.3/5.5)", () => {
  it("pr-year-1: FFFF 2026 222 666 with soap as zero", () => {
    // S1=Bams for the year digits, 222 in Craks, 666 in Dots
    const tiles = T("FLx4 B2 D0 B2 B6 C2x3 D6x3");
    const m = matchHand(tiles, hand("pr-year-1"));
    expect(m).not.toBeNull();
    expect(m!.suitBinding.S1).toBe("B");
    expect(m!.jokersUsed).toBe(0);
  });

  it("pr-year-1: jokers allowed in the pungs but hand still matches", () => {
    const tiles = T("FLx4 B2 D0 B2 B6 C2x2 JK D6x2 JK");
    const m = matchHand(tiles, hand("pr-year-1"));
    expect(m).not.toBeNull();
    expect(m!.jokersUsed).toBe(2);
  });

  it("pr-like-1: like numbers picks the right number (7s)", () => {
    const tiles = T("B7x4 C7x3 D7x3 FLx2 WNx2");
    const m = matchHand(tiles, hand("pr-like-1"));
    expect(m).not.toBeNull();
    expect(m!.likeNumber).toBe(7);
  });

  it("pr-consec-1: run shifted to 4-8 in one suit", () => {
    // printed 1-5, offset +3 → 444 555 66 777 888 all Dots
    const tiles = T("D4x3 D5x3 D6x2 D7x3 D8x3");
    const m = matchHand(tiles, hand("pr-consec-1"));
    expect(m).not.toBeNull();
    expect(m!.runOffset).toBe(3);
    expect(m!.suitBinding.S1).toBe("D");
  });

  it("pr-consec-2: three-suit run shifted to 5-8", () => {
    // printed 1,2,3,4 offset +4 → 555 6666 777 8888; S1/S2/S3 distinct
    const tiles = T("B5x3 C6x4 D7x3 B8x4");
    const m = matchHand(tiles, hand("pr-consec-2"));
    expect(m).not.toBeNull();
    expect(m!.runOffset).toBe(4);
    expect(new Set([m!.suitBinding.S1, m!.suitBinding.S2, m!.suitBinding.S3]).size).toBe(3);
  });

  it("pr-quint-1: quints complete with jokers (only 4 naturals exist)", () => {
    const tiles = T("B4x4 JK C5x4 JK FLx4");
    const m = matchHand(tiles, hand("pr-quint-1"));
    expect(m).not.toBeNull();
    expect(m!.jokersUsed).toBe(2);
  });

  it("pr-winds-1: four wind pungs + any-dragon pair", () => {
    const tiles = T("WNx3 WEx3 WWx3 WSx3 DGx2");
    expect(matchHand(tiles, hand("pr-winds-1"))).not.toBeNull();
  });

  it("pr-dragons-1: dragons must match their suit (Craks↔Red, Bams↔Green)", () => {
    const tiles = T("C2x3 DRx4 B4x3 DGx4");
    const m = matchHand(tiles, hand("pr-dragons-1"));
    expect(m).not.toBeNull();
    expect(m!.suitBinding.S1).toBe("C");
    expect(m!.suitBinding.S2).toBe("B");
  });

  it("pr-even-1, pr-odd-1, pr-369-1: straightforward structures", () => {
    expect(matchHand(T("B2x3 B4x4 B6x3 B8x4"), hand("pr-even-1"))).not.toBeNull();
    expect(matchHand(T("B1x3 B3x2 C5x3 C7x2 D9x4"), hand("pr-odd-1"))).not.toBeNull();
    expect(matchHand(T("B3x3 C3x2 C6x3 D9x4 FLx2"), hand("pr-369-1"))).not.toBeNull();
  });

  it("pr-sp-1: all-pairs concealed hand", () => {
    const tiles = T("B1x2 B3x2 B5x2 B7x2 B9x2 FLx2 DRx2");
    expect(matchHand(tiles, hand("pr-sp-1"))).not.toBeNull();
  });

  it("pr-special-1: wind singles + flower pair + two kongs", () => {
    const tiles = T("WN WE WW WS FLx2 C1x4 C9x4");
    expect(matchHand(tiles, hand("pr-special-1"))).not.toBeNull();
  });
});

describe("matcher — joker rules (FR-4.3)", () => {
  it("rejects a joker standing in a PAIR", () => {
    // pr-sp-1 is all pairs; swap one natural for a joker → no match
    const tiles = T("B1x2 B3x2 B5x2 B7x2 B9 JK FLx2 DRx2");
    expect(matchHand(tiles, hand("pr-sp-1"))).toBeNull();
  });

  it("rejects a joker standing in a SINGLE (year digits)", () => {
    // pr-year-1's '0' single replaced by a joker → no match
    const tiles = T("FLx4 B2 JK B2 B6 C2x3 D6x3");
    expect(matchHand(tiles, hand("pr-year-1"))).toBeNull();
  });

  it("rejects a joker standing in a wind SINGLE", () => {
    const tiles = T("WN WE WW JK FLx2 C1x4 C9x4");
    expect(matchHand(tiles, hand("pr-special-1"))).toBeNull();
  });

  it("accepts an all-joker pung inside a kong group", () => {
    // pr-even-1 with the 8-kong entirely jokers except one natural elsewhere ok
    const tiles = T("B2x3 B4x4 B6x3 B8 JKx3");
    const m = matchHand(tiles, hand("pr-even-1"));
    expect(m).not.toBeNull();
    expect(m!.jokersUsed).toBe(3);
  });
});

describe("matcher — structural negatives", () => {
  it("rejects when different suit slots resolve to the SAME suit", () => {
    // pr-consec-2 needs three different suits; give all one suit
    const tiles = T("B1x3 B2x4 B3x3 B4x4");
    expect(matchHand(tiles, hand("pr-consec-2"))).toBeNull();
  });

  it("rejects a broken (non-consecutive) run", () => {
    // 1,2,3,5 is not a run for printed 1,2,3,4
    const tiles = T("B1x3 C2x4 D3x3 B5x4");
    expect(matchHand(tiles, hand("pr-consec-2"))).toBeNull();
  });

  it("rejects a run that would fall off the card (needs 6-9 span for 5 numbers)", () => {
    // printed span 1-5 can shift at most +4; 6,7,8,9 + a 10 is impossible —
    // simulate by giving 5 distinct numbers starting at 6 (6,7,8,9 + wrap 1)
    const tiles = T("D6x3 D7x3 D8x2 D9x3 D1x3");
    expect(matchHand(tiles, hand("pr-consec-1"))).toBeNull();
  });

  it("rejects dragons that cannot align with their suits", () => {
    // 2s are in Bams, which need GREEN dragons — but the rack has
    // Red + Soap dragons only, and no other suit-binding works either.
    const tiles = T("B2x3 DRx4 C4x3 D0x4");
    expect(matchHand(tiles, hand("pr-dragons-1"))).toBeNull();
  });

  it("accepts either valid suit\u2194dragon orientation", () => {
    // B2+Green / C4+Red is just as legal as the C2+Red / B4+Green case.
    const tiles = T("B2x3 DGx4 C4x3 DRx4");
    const m = matchHand(tiles, hand("pr-dragons-1"));
    expect(m).not.toBeNull();
    expect(m!.suitBinding.S1).toBe("B");
  });

  it("rejects a 14-tile rack with leftovers that fit no interpretation", () => {
    const tiles = T("B2x3 B4x4 B6x3 B8x3 WN");
    expect(matchHand(tiles, hand("pr-even-1"))).toBeNull();
  });

  it("rejects wrong tile counts (13 or 15 tiles)", () => {
    expect(matchHand(T("B2x3 B4x4 B6x3 B8x3"), hand("pr-even-1"))).toBeNull();
    expect(matchHand(T("B2x3 B4x4 B6x4 B8x4"), hand("pr-even-1"))).toBeNull();
  });

  it("like-number hand cannot mix two different numbers", () => {
    const tiles = T("B7x4 C7x3 D8x3 FLx2 WNx2");
    expect(matchHand(tiles, hand("pr-like-1"))).toBeNull();
  });

  it("any-wind pair must be ONE wind, not two different winds", () => {
    const tiles = T("B7x4 C7x3 D7x3 FLx2 WN WS");
    expect(matchHand(tiles, hand("pr-like-1"))).toBeNull();
  });
});

describe("matchCard — whole-card scan (FR-5.2)", () => {
  it("finds the right hand among all 12", () => {
    const tiles = T("B2x3 B4x4 B6x3 B8x4");
    const results = matchCard(tiles, card);
    expect(results.map((r) => r.handId)).toContain("pr-even-1");
  });

  it("returns empty for a garbage rack", () => {
    const tiles = T("B1 B2 B3 C4 C5 C6 D7 D8 D9 WN WE DR FL JK");
    expect(matchCard(tiles, card)).toEqual([]);
  });
});

describe("validateMahj — concealed rule + false Mahj (FR-4.5, FR-5.4)", () => {
  it("accepts a concealed hand with zero exposures", () => {
    const tiles = T("B1x2 B3x2 B5x2 B7x2 B9x2 FLx2 DRx2");
    const v = validateMahj(tiles, hand("pr-sp-1"), { exposureCount: 0, wonOnDiscard: true });
    expect(v.valid).toBe(true);
  });

  it("rejects a concealed hand made with prior exposures", () => {
    const tiles = T("B1x2 B3x2 B5x2 B7x2 B9x2 FLx2 DRx2");
    const v = validateMahj(tiles, hand("pr-sp-1"), { exposureCount: 1, wonOnDiscard: false });
    expect(v.valid).toBe(false);
    expect(v.reason).toMatch(/concealed/i);
  });

  it("flags a false Mahj (tiles do not match)", () => {
    const tiles = T("B1x2 B3x2 B5x2 B7x2 B9x2 FLx2 DR DG");
    const v = validateMahj(tiles, hand("pr-sp-1"), { exposureCount: 0, wonOnDiscard: false });
    expect(v.valid).toBe(false);
    expect(v.reason).toMatch(/do not match/i);
  });

  it("exposed hands allow exposures", () => {
    const tiles = T("B2x3 B4x4 B6x3 B8x4");
    const v = validateMahj(tiles, hand("pr-even-1"), { exposureCount: 2, wonOnDiscard: true });
    expect(v.valid).toBe(true);
  });
});

describe("sextet support (new pattern on the 2026 card)", () => {
  // A sextet hand fixture: 666666 in one suit + kong F + kong 8 same suit = 6+4+4 = 14
  const sextetHand: CardHand = {
    id: "t-sextet-1",
    category: "SPECIAL HANDS",
    name: "SEXTET TEST",
    value: 40,
    concealed: false,
    flags: { consecutiveRun: false, likeNumbers: false },
    groups: [
      { kind: "sextet", tile: "6", suit: "S1" },
      { kind: "kong", tile: "F", suit: null },
      { kind: "kong", tile: "8", suit: "S1" },
    ],
  };

  it("validator accepts a sextet hand totaling 14", async () => {
    const { validateCard } = await import("../src/engine/card/schema");
    const card = { edition: "2026", schemaVersion: 2, hands: [sextetHand] };
    expect(validateCard(card)).toEqual([]);
  });

  it("matches a sextet built from 4 naturals + 2 jokers", () => {
    const tiles = T("B6x4 JKx2 FLx4 B8x4");
    const m = matchHand(tiles, sextetHand);
    expect(m).not.toBeNull();
    expect(m!.jokersUsed).toBe(2);
    expect(m!.groups.find((g) => g.kind === "sextet")!.naturals).toBe(4);
  });

  it("matches a sextet using extra jokers (3 naturals + 3 jokers)", () => {
    const tiles = T("B6x3 JKx3 FLx4 B8x4");
    expect(matchHand(tiles, sextetHand)).not.toBeNull();
  });

  it("rejects an impossible sextet (only 1 joker; max 4 naturals exist)", () => {
    // 4 naturals + 1 joker = 5 tiles, cannot fill 6 — the 14th tile is junk
    const tiles = T("B6x4 JK WN FLx4 B8x4");
    expect(matchHand(tiles, sextetHand)).toBeNull();
  });

  it("rejects jokers migrating from the sextet into the flower KONG when short elsewhere", () => {
    // Only 2 flowers: kong F needs 2 jokers, sextet needs 2 jokers, but we have 3 total
    const tiles = T("B6x4 JKx3 FLx2 B8x4 WN");
    expect(matchHand(tiles, sextetHand)).toBeNull();
  });
});
