/**
 * tiles.ts — The physical tile set.
 *
 * American Mah Jongg uses 152 tiles:
 *   Suits   : Bams (B), Craks (C), Dots (D) — numbers 1–9, four of each = 108
 *   Winds   : N, E, W, S — four of each                                =  16
 *   Dragons : Red (R), Green (G), Soap (0) — four of each              =  12
 *   Flowers : 8 tiles (distinct artwork, but interchangeable in rules) =   8
 *   Jokers  : 8 wild tiles                                             =   8
 *
 * Dragon ↔ suit correspondence (used by "dragon matching suit" hands):
 *   Red ↔ Craks, Green ↔ Bams, Soap ↔ Dots.
 * The Soap dragon also stands in for the digit 0 in year hands.
 */

export type Suit = "B" | "C" | "D";
export type WindDir = "N" | "E" | "W" | "S";
export type DragonColor = "R" | "G" | "0";

export type Tile =
  | { kind: "suit"; suit: Suit; num: number } // num 1–9
  | { kind: "wind"; dir: WindDir }
  | { kind: "dragon"; color: DragonColor }
  | { kind: "flower" }
  | { kind: "joker" };

export const SUITS: readonly Suit[] = ["B", "C", "D"];
export const WINDS: readonly WindDir[] = ["N", "E", "W", "S"];
export const DRAGONS: readonly DragonColor[] = ["R", "G", "0"];

/** Dragon that "matches" each suit (per NMJL card color-coding). */
export const DRAGON_FOR_SUIT: Record<Suit, DragonColor> = {
  C: "R", // Craks ↔ Red
  B: "G", // Bams ↔ Green
  D: "0", // Dots ↔ Soap
};

/**
 * A canonical string key for a tile, used for counting/multisets.
 * Examples: "B5" (5 Bam), "WN" (North wind), "DR" (Red dragon),
 * "FL" (any flower), "JK" (joker).
 * All 8 flowers share one key because NMJL rules treat them as interchangeable.
 */
export type TileKey = string;

export function tileKey(t: Tile): TileKey {
  switch (t.kind) {
    case "suit":
      return `${t.suit}${t.num}`;
    case "wind":
      return `W${t.dir}`;
    case "dragon":
      return `D${t.color}`;
    case "flower":
      return "FL";
    case "joker":
      return "JK";
  }
}

/** Human-readable name, for logs and tests. */
export function tileName(t: Tile): string {
  switch (t.kind) {
    case "suit":
      return `${t.num} ${t.suit === "B" ? "Bam" : t.suit === "C" ? "Crak" : "Dot"}`;
    case "wind":
      return `${t.dir} Wind`;
    case "dragon":
      return t.color === "R" ? "Red Dragon" : t.color === "G" ? "Green Dragon" : "Soap";
    case "flower":
      return "Flower";
    case "joker":
      return "Joker";
  }
}

/** Build the complete, ordered 152-tile set. */
export function buildTileSet(): Tile[] {
  const tiles: Tile[] = [];
  for (const suit of SUITS)
    for (let num = 1; num <= 9; num++)
      for (let i = 0; i < 4; i++) tiles.push({ kind: "suit", suit, num });
  for (const dir of WINDS)
    for (let i = 0; i < 4; i++) tiles.push({ kind: "wind", dir });
  for (const color of DRAGONS)
    for (let i = 0; i < 4; i++) tiles.push({ kind: "dragon", color });
  for (let i = 0; i < 8; i++) tiles.push({ kind: "flower" });
  for (let i = 0; i < 8; i++) tiles.push({ kind: "joker" });
  return tiles;
}

/** Count tiles into a multiset keyed by TileKey. */
export function countTiles(tiles: readonly Tile[]): Map<TileKey, number> {
  const m = new Map<TileKey, number>();
  for (const t of tiles) {
    const k = tileKey(t);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}
