import { describe, it, expect } from "vitest";
import { buildTileSet, countTiles, tileKey, DRAGON_FOR_SUIT } from "../src/engine/tiles.js";
import { makeRng, shuffle, hashSeed } from "../src/engine/rng.js";
import { dealNewGame, drawTile, wallCount, isWallExhausted } from "../src/engine/wall.js";

describe("tile set (FR-2.1)", () => {
  const tiles = buildTileSet();

  it("has exactly 152 tiles", () => {
    expect(tiles.length).toBe(152);
  });

  it("has the correct composition (Appendix B)", () => {
    const c = countTiles(tiles);
    // 27 distinct suit tiles × 4
    let suitTotal = 0;
    for (const s of ["B", "C", "D"])
      for (let n = 1; n <= 9; n++) {
        expect(c.get(`${s}${n}`)).toBe(4);
        suitTotal += 4;
      }
    expect(suitTotal).toBe(108);
    for (const w of ["N", "E", "W", "S"]) expect(c.get(`W${w}`)).toBe(4); // 16
    for (const d of ["R", "G", "0"]) expect(c.get(`D${d}`)).toBe(4); // 12
    expect(c.get("FL")).toBe(8);
    expect(c.get("JK")).toBe(8);
  });

  it("maps dragons to their matching suits", () => {
    expect(DRAGON_FOR_SUIT.C).toBe("R"); // Craks ↔ Red
    expect(DRAGON_FOR_SUIT.B).toBe("G"); // Bams ↔ Green
    expect(DRAGON_FOR_SUIT.D).toBe("0"); // Dots ↔ Soap
  });

  it("produces stable tile keys", () => {
    expect(tileKey({ kind: "suit", suit: "B", num: 5 })).toBe("B5");
    expect(tileKey({ kind: "wind", dir: "N" })).toBe("WN");
    expect(tileKey({ kind: "dragon", color: "0" })).toBe("D0");
    expect(tileKey({ kind: "flower" })).toBe("FL");
    expect(tileKey({ kind: "joker" })).toBe("JK");
  });
});

describe("seeded RNG (FR-2.2)", () => {
  it("same seed → identical sequence", () => {
    const a = makeRng("chuck-42");
    const b = makeRng("chuck-42");
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it("different seeds → different shuffles", () => {
    const s1 = shuffle([...Array(50).keys()], makeRng("seed-1"));
    const s2 = shuffle([...Array(50).keys()], makeRng("seed-2"));
    expect(s1).not.toEqual(s2);
  });

  it("shuffle is a permutation (nothing lost or duplicated)", () => {
    const items = [...Array(152).keys()];
    const s = shuffle(items, makeRng("perm"));
    expect([...s].sort((x, y) => x - y)).toEqual(items);
  });

  it("hashSeed is deterministic", () => {
    expect(hashSeed("mahj")).toBe(hashSeed("mahj"));
  });
});

describe("wall & deal (FR-2.3, FR-2.5)", () => {
  it("deals 14 to East and 13 to the others; 99 remain", () => {
    const d = dealNewGame("game-001");
    expect(d.hands[0]!.length).toBe(14);
    expect(d.hands[1]!.length).toBe(13);
    expect(d.hands[2]!.length).toBe(13);
    expect(d.hands[3]!.length).toBe(13);
    expect(wallCount(d)).toBe(99);
  });

  it("deal is deterministic per seed and conserves all 152 tiles", () => {
    const d1 = dealNewGame("repro");
    const d2 = dealNewGame("repro");
    expect(d1.hands).toEqual(d2.hands);
    expect(d1.wall).toEqual(d2.wall);

    const all = [...d1.hands.flat(), ...d1.wall];
    expect(all.length).toBe(152);
    const c = countTiles(all);
    expect(c.get("JK")).toBe(8);
    expect(c.get("FL")).toBe(8);
    expect(c.get("B5")).toBe(4);
  });

  it("draws until exhaustion, then signals washout", () => {
    const d = dealNewGame("washout");
    let draws = 0;
    while (drawTile(d) !== null) draws++;
    expect(draws).toBe(99);
    expect(isWallExhausted(d)).toBe(true);
    expect(drawTile(d)).toBeNull();
  });
});
