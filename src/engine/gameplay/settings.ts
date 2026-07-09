/**
 * gameplay/settings.ts — Table rules + save/resume (Phase 4 scope,
 * engine-side half).
 *
 * TABLE RULES: one object the whole app reads. Engine-enforced rules are
 * consumed here and in charleston.ts; UI-level settings (confirmation
 * dialogs, timers, Lightbulb visibility) ride along so a saved game and a
 * multiplayer host config (M3, if ever) use the same shape.
 *
 * SAVE/RESUME: GamePlayState is already pure JSON data (a deliberate
 * Phase 2 decision), so saving is an envelope + integrity validation.
 * Loading REFUSES a save that fails tile conservation (152 tiles across
 * racks + exposures + discards + wall + pending) or references an
 * unknown phase — a corrupted save must never reach gameplay.
 */

import { GamePlayState } from "./turns";
import { Tile } from "../tiles";

export interface TableRules {
  /** Engine-enforced (charleston.ts): may players pass blind? */
  blindPassAllowed: boolean;
  /** Engine-flow: offer the optional second Charleston at all? */
  secondCharlestonAllowed: boolean;
  /** UI: seconds the claim window stays open (0 = manual close). */
  claimWindowSeconds: number;
  /** UI: require a confirmation tap before a discard is final. */
  discardConfirmation: boolean;
  /** UI: is the Lightbulb button available in this game? */
  lightbulbEnabled: boolean;
  /** App: may a human seat be handed to AI control mid-game? */
  aiTakeoverAllowed: boolean;
}

export const DEFAULT_RULES: TableRules = {
  blindPassAllowed: true,
  secondCharlestonAllowed: true,
  claimWindowSeconds: 5,
  discardConfirmation: true,
  lightbulbEnabled: true,
  aiTakeoverAllowed: true,
};

/* ---------------- save / resume ---------------- */

export const SAVE_SCHEMA_VERSION = 1;

export interface SavedGame {
  schemaVersion: number;
  savedAt: string; // ISO timestamp
  cardEdition: string;
  rules: TableRules;
  /** Which seats are AI-controlled (supports mid-game AI takeover). */
  aiSeats: number[];
  state: GamePlayState;
}

export function serializeGame(
  state: GamePlayState,
  cardEdition: string,
  rules: TableRules,
  aiSeats: number[],
): string {
  const save: SavedGame = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    cardEdition,
    rules,
    aiSeats,
    state,
  };
  return JSON.stringify(save);
}

const PHASES = new Set(["awaiting_discard", "claim_window", "finished"]);

function countAllTiles(s: GamePlayState): number {
  return (
    s.racks.flat().length +
    s.exposures.flat().reduce((n, e) => n + e.tiles.length, 0) +
    s.discardPile.length +
    s.wall.length +
    (s.pending ? 1 : 0)
  );
}

function looksLikeTile(t: unknown): t is Tile {
  const k = (t as Tile)?.kind;
  return ["suit", "wind", "dragon", "flower", "joker"].includes(k as string);
}

/**
 * Parse and validate a saved game. Throws with a readable message when
 * the save is corrupt or from an incompatible schema version.
 */
export function deserializeGame(json: string): SavedGame {
  let save: SavedGame;
  try {
    save = JSON.parse(json) as SavedGame;
  } catch {
    throw new Error("Save file is not valid JSON.");
  }
  if (save?.schemaVersion !== SAVE_SCHEMA_VERSION) {
    throw new Error(
      `Save schema version ${String(save?.schemaVersion)} is not supported (expected ${SAVE_SCHEMA_VERSION}).`,
    );
  }
  const s = save.state;
  if (!s || !PHASES.has(s.phase)) throw new Error("Save has an unknown game phase.");
  if (!Array.isArray(s.racks) || s.racks.length !== 4)
    throw new Error("Save must contain exactly four racks.");
  if (!Array.isArray(s.exposures) || s.exposures.length !== 4)
    throw new Error("Save must contain exactly four exposure lists.");
  if (![0, 1, 2, 3].includes(s.currentSeat))
    throw new Error("Save has an invalid current seat.");
  const everyTile = [
    ...s.racks.flat(),
    ...s.exposures.flat().flatMap((e) => e.tiles),
    ...s.discardPile,
    ...s.wall,
    ...(s.pending ? [s.pending.tile] : []),
  ];
  if (!everyTile.every(looksLikeTile))
    throw new Error("Save contains malformed tiles.");
  if (s.phase !== "finished" && countAllTiles(s) !== 152)
    throw new Error(
      `Save fails tile conservation (${countAllTiles(s)}/152) — refusing to load a corrupted game.`,
    );
  if (!Array.isArray(save.aiSeats) || save.aiSeats.some((x) => ![0, 1, 2, 3].includes(x)))
    throw new Error("Save has an invalid AI-seat list.");
  return save;
}
