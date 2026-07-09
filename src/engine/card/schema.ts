/**
 * card/schema.ts — The card data format (schemaVersion 2) and its validator.
 *
 * This is the "socketed ROM" of the system: the engine has no hands baked
 * in. It loads a card JSON — produced by the NMJL Card Transcriber tool —
 * and everything (matching, scoring, later the Lightbulb) reads from it.
 * A new year's card is just a new JSON file; no code changes.
 *
 * Group tile codes (same vocabulary as the transcriber):
 *   "1".."9"  number tile in the group's suit slot
 *   "0"       Soap dragon standing in for the digit zero (year hands)
 *   "F"       Flower
 *   "N" "E" "W" "S"  specific winds        "AW"  any one wind
 *   "DR" "DG" "D0"   specific dragons      "AD"  any one dragon
 *   "DM"      dragon matching the group's suit slot (R↔Craks, G↔Bams, 0↔Dots)
 *
 * Suit slots "S1"/"S2"/"S3" are abstract: each slot binds to one real suit
 * (Bams/Craks/Dots) and DIFFERENT slots must bind to DIFFERENT suits —
 * exactly like the ink colors on the printed card.
 */

export type GroupKind = "single" | "pair" | "pung" | "kong" | "quint" | "sextet";
export const GROUP_SIZE: Record<GroupKind, number> = {
  single: 1,
  pair: 2,
  pung: 3,
  kong: 4,
  quint: 5,
  sextet: 6, // new pattern on the 2026 NMJL card; needs >=2 jokers (4 naturals exist)
};

export type GroupTile =
  | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
  | "0" | "F"
  | "N" | "E" | "W" | "S" | "AW"
  | "DR" | "DG" | "D0" | "DM" | "AD";

export type SuitSlot = "S1" | "S2" | "S3";

/** Tiles that must carry a suit slot. */
export const NEEDS_SUIT: ReadonlySet<string> = new Set([
  "1", "2", "3", "4", "5", "6", "7", "8", "9", "DM",
]);
/** Tiles that must NOT carry a suit slot. */
export const NO_SUIT: ReadonlySet<string> = new Set([
  "0", "F", "N", "E", "W", "S", "AW", "DR", "DG", "D0", "AD",
]);

export interface CardGroup {
  kind: GroupKind;
  tile: GroupTile;
  suit: SuitSlot | null;
}

export interface CardHand {
  id: string;
  category: string;
  name: string;
  value: number;
  concealed: boolean;
  flags: {
    /** Printed numbers may shift together to any valid consecutive run. */
    consecutiveRun: boolean;
    /** Printed numbers are a stand-in for any single number 1–9. */
    likeNumbers: boolean;
  };
  groups: CardGroup[];
  notes?: string;
}

export interface Card {
  edition: string;
  schemaVersion: number;
  hands: CardHand[];
}

export interface CardIssue {
  handId: string | null; // null = card-level issue
  message: string;
}

const VALID_KINDS = new Set(Object.keys(GROUP_SIZE));
const VALID_TILES = new Set([...NEEDS_SUIT, ...NO_SUIT]);
const VALID_SLOTS = new Set(["S1", "S2", "S3"]);

/**
 * Structural validation of a card, run at import/load time so a
 * transcription typo is caught before it can corrupt a game.
 * Returns [] when the card is valid.
 */
export function validateCard(input: unknown): CardIssue[] {
  const issues: CardIssue[] = [];
  const card = input as Partial<Card> | null;

  if (!card || typeof card !== "object") {
    return [{ handId: null, message: "Card is not an object." }];
  }
  if (typeof card.edition !== "string" || card.edition.trim() === "") {
    issues.push({ handId: null, message: "Card is missing an edition string." });
  }
  if (!Array.isArray(card.hands)) {
    issues.push({ handId: null, message: "Card is missing a hands array." });
    return issues;
  }
  if (card.hands.length === 0) {
    issues.push({ handId: null, message: "Card has no hands." });
  }

  const seenIds = new Set<string>();
  card.hands.forEach((hand, idx) => {
    const h = hand as Partial<CardHand>;
    const hid = typeof h.id === "string" && h.id ? h.id : `#${idx}`;

    if (typeof h.id !== "string" || !h.id) {
      issues.push({ handId: hid, message: "Hand is missing an id." });
    } else if (seenIds.has(h.id)) {
      issues.push({ handId: hid, message: `Duplicate hand id "${h.id}".` });
    } else {
      seenIds.add(h.id);
    }

    if (typeof h.name !== "string" || !h.name)
      issues.push({ handId: hid, message: "Hand is missing a name." });
    if (typeof h.category !== "string" || !h.category)
      issues.push({ handId: hid, message: "Hand is missing a category." });
    if (typeof h.value !== "number" || !(h.value > 0))
      issues.push({ handId: hid, message: "Hand value must be a positive number." });
    if (typeof h.concealed !== "boolean")
      issues.push({ handId: hid, message: "Hand concealed flag must be boolean." });
    if (
      !h.flags ||
      typeof h.flags.consecutiveRun !== "boolean" ||
      typeof h.flags.likeNumbers !== "boolean"
    )
      issues.push({ handId: hid, message: "Hand flags must include boolean consecutiveRun and likeNumbers." });

    if (!Array.isArray(h.groups) || h.groups.length === 0) {
      issues.push({ handId: hid, message: "Hand has no groups." });
      return;
    }

    let total = 0;
    h.groups.forEach((g, gi) => {
      const grp = g as Partial<CardGroup>;
      if (!grp.kind || !VALID_KINDS.has(grp.kind)) {
        issues.push({ handId: hid, message: `Group ${gi + 1}: invalid kind "${String(grp.kind)}".` });
        return;
      }
      total += GROUP_SIZE[grp.kind];
      if (!grp.tile || !VALID_TILES.has(grp.tile)) {
        issues.push({ handId: hid, message: `Group ${gi + 1}: invalid tile "${String(grp.tile)}".` });
        return;
      }
      if (NEEDS_SUIT.has(grp.tile) && !VALID_SLOTS.has(grp.suit as string)) {
        issues.push({ handId: hid, message: `Group ${gi + 1}: tile "${grp.tile}" requires a suit slot.` });
      }
      if (NO_SUIT.has(grp.tile) && grp.suit != null) {
        issues.push({ handId: hid, message: `Group ${gi + 1}: tile "${grp.tile}" must not have a suit slot.` });
      }
      // Naturals cap: only 4 copies of any specific tile exist. Groups of 5
      // are legal (jokers), but a pair/single never uses jokers, so any
      // group is fine here — the joker feasibility is a matcher concern.
    });

    if (total !== 14) {
      issues.push({ handId: hid, message: `Hand totals ${total} tiles; must be exactly 14.` });
    }

    if (h.flags?.consecutiveRun && h.flags?.likeNumbers) {
      issues.push({ handId: hid, message: "consecutiveRun and likeNumbers cannot both be set." });
    }
  });

  return issues;
}

/** Parse + validate in one step. Throws with a readable report if invalid. */
export function loadCard(input: unknown): Card {
  const issues = validateCard(input);
  if (issues.length > 0) {
    const report = issues
      .map((i) => (i.handId ? `[${i.handId}] ${i.message}` : i.message))
      .join("\n");
    throw new Error(`Invalid card:\n${report}`);
  }
  return input as Card;
}
