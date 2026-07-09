/**
 * wall.ts — Wall building, deal, draw, exhaustion (FR-2.1–2.5).
 *
 * Per our PRD corrections: American Mah Jongg has NO dead wall and no
 * replacement draws for Kongs — the wall is a single draw pile. When it
 * empties and the last discard goes unclaimed, the game is a wall game
 * (washout).
 *
 * Deal: East receives 14 tiles, the other three seats receive 13
 * (53 dealt, 99 remain in the wall).
 */

import { Tile, buildTileSet } from "./tiles";
import { makeRng, shuffle } from "./rng";

export type Seat = 0 | 1 | 2 | 3; // 0 = East (dealer)
export const SEATS: readonly Seat[] = [0, 1, 2, 3];

export interface Deal {
  seed: string;
  /** hands[0] is East with 14 tiles; seats 1–3 have 13. */
  hands: Tile[][];
  /** Remaining draw pile. Index 0 is the NEXT tile to be drawn. */
  wall: Tile[];
}

/** Shuffle the full 152-tile set and deal. Deterministic per seed. */
export function dealNewGame(seed: string): Deal {
  const rng = makeRng(seed);
  const shuffled = shuffle(buildTileSet(), rng);

  const hands: Tile[][] = [[], [], [], []];
  let cursor = 0;

  // Traditional deal: 3 rounds of 4 tiles to each seat starting with East…
  for (let round = 0; round < 3; round++) {
    for (const seat of SEATS) {
      hands[seat]!.push(...shuffled.slice(cursor, cursor + 4));
      cursor += 4;
    }
  }
  // …then 2 more to East and 1 to each other seat.
  hands[0]!.push(shuffled[cursor]!, shuffled[cursor + 1]!);
  cursor += 2;
  for (const seat of [1, 2, 3] as const) {
    hands[seat]!.push(shuffled[cursor]!);
    cursor += 1;
  }

  return { seed, hands, wall: shuffled.slice(cursor) };
}

/** Draw the next tile. Returns null when the wall is exhausted (washout). */
export function drawTile(deal: Deal): Tile | null {
  return deal.wall.shift() ?? null;
}

export function wallCount(deal: Deal): number {
  return deal.wall.length;
}

export function isWallExhausted(deal: Deal): boolean {
  return deal.wall.length === 0;
}
