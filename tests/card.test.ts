import { describe, it, expect } from "vitest";
import { validateCard, loadCard, GROUP_SIZE } from "../src/engine/card/schema.js";
import { getPracticeCard } from "../src/engine/index.js";

describe("card validator (FR-5.1)", () => {
  it("accepts the bundled practice card", () => {
    const card = getPracticeCard();
    expect(card.edition).toBe("PRACTICE-1");
    expect(card.hands.length).toBe(12);
    expect(validateCard(card)).toEqual([]);
  });

  it("every practice hand totals exactly 14 tiles", () => {
    for (const h of getPracticeCard().hands) {
      const total = h.groups.reduce((s, g) => s + GROUP_SIZE[g.kind], 0);
      expect(total, h.id).toBe(14);
    }
  });

  it("rejects a non-object", () => {
    expect(validateCard(null).length).toBeGreaterThan(0);
    expect(validateCard("nope").length).toBeGreaterThan(0);
  });

  it("rejects a hand that does not total 14", () => {
    const bad = {
      edition: "X", schemaVersion: 2,
      hands: [{
        id: "h1", category: "TEST", name: "T", value: 25, concealed: false,
        flags: { consecutiveRun: false, likeNumbers: false },
        groups: [{ kind: "pung", tile: "1", suit: "S1" }],
      }],
    };
    const issues = validateCard(bad);
    expect(issues.some((i) => i.message.includes("totals 3"))).toBe(true);
  });

  it("rejects number tiles without a suit slot", () => {
    const bad = {
      edition: "X", schemaVersion: 2,
      hands: [{
        id: "h1", category: "TEST", name: "T", value: 25, concealed: false,
        flags: { consecutiveRun: false, likeNumbers: false },
        groups: [
          { kind: "kong", tile: "1", suit: null },
          { kind: "kong", tile: "2", suit: "S1" },
          { kind: "pung", tile: "3", suit: "S1" },
          { kind: "pung", tile: "4", suit: "S1" },
        ],
      }],
    };
    expect(validateCard(bad).some((i) => i.message.includes("requires a suit slot"))).toBe(true);
  });

  it("rejects a suit slot on winds/flowers", () => {
    const bad = {
      edition: "X", schemaVersion: 2,
      hands: [{
        id: "h1", category: "TEST", name: "T", value: 25, concealed: false,
        flags: { consecutiveRun: false, likeNumbers: false },
        groups: [
          { kind: "kong", tile: "F", suit: "S1" },
          { kind: "kong", tile: "1", suit: "S1" },
          { kind: "pung", tile: "2", suit: "S1" },
          { kind: "pung", tile: "3", suit: "S1" },
        ],
      }],
    };
    expect(validateCard(bad).some((i) => i.message.includes("must not have a suit slot"))).toBe(true);
  });

  it("rejects duplicate hand ids and invalid tiles/kinds", () => {
    const mk = (id: string) => ({
      id, category: "TEST", name: "T", value: 25, concealed: false,
      flags: { consecutiveRun: false, likeNumbers: false },
      groups: [
        { kind: "kong", tile: "1", suit: "S1" },
        { kind: "kong", tile: "2", suit: "S1" },
        { kind: "pung", tile: "3", suit: "S1" },
        { kind: "pung", tile: "4", suit: "S1" },
      ],
    });
    const dup = { edition: "X", schemaVersion: 2, hands: [mk("a"), mk("a")] };
    expect(validateCard(dup).some((i) => i.message.includes("Duplicate"))).toBe(true);

    const badTile = { edition: "X", schemaVersion: 2, hands: [{ ...mk("a"), groups: [{ kind: "kong", tile: "ZZ", suit: null }] }] };
    expect(validateCard(badTile).some((i) => i.message.includes('invalid tile'))).toBe(true);

    const badKind = { edition: "X", schemaVersion: 2, hands: [{ ...mk("a"), groups: [{ kind: "septet", tile: "1", suit: "S1" }] }] };
    expect(validateCard(badKind).some((i) => i.message.includes("invalid kind"))).toBe(true);
  });

  it("rejects both flags set at once", () => {
    const bad = {
      edition: "X", schemaVersion: 2,
      hands: [{
        id: "h1", category: "TEST", name: "T", value: 25, concealed: false,
        flags: { consecutiveRun: true, likeNumbers: true },
        groups: [
          { kind: "kong", tile: "1", suit: "S1" },
          { kind: "kong", tile: "2", suit: "S1" },
          { kind: "pung", tile: "3", suit: "S1" },
          { kind: "pung", tile: "4", suit: "S1" },
        ],
      }],
    };
    expect(validateCard(bad).some((i) => i.message.includes("cannot both"))).toBe(true);
  });

  it("loadCard throws a readable report on invalid input", () => {
    expect(() => loadCard({ edition: "X", schemaVersion: 2, hands: [] })).toThrow(/no hands/i);
  });
});
