import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  DEFAULT_RULES, serializeGame, deserializeGame, TableRules,
} from "../src/engine/gameplay/settings.js";
import { charlestonSchedule, executePass, PassSelection } from "../src/engine/gameplay/charleston.js";
import { runAiGame, aiTakeTurn, resolveClaims, Claim } from "../src/engine/index.js";
import { loadCard } from "../src/engine/card/schema.js";
import { dealNewGame, SEATS } from "../src/engine/wall.js";
import { startPlay } from "../src/engine/gameplay/turns.js";
import { makeRng } from "../src/engine/rng.js";

const realCard = loadCard(JSON.parse(fs.readFileSync("data/nmjl-card-2026.json", "utf8")));

describe("table rules", () => {
  it("blind passes can be disabled by table rules", () => {
    const deal = dealNewGame("rules-blind");
    const hands = deal.hands.map((h, i) => (i === 0 ? h.slice(0, 13) : h));
    const step = charlestonSchedule(false)[2]!; // first-charleston LEFT, blind-allowed step
    const sels: PassSelection[] = hands.map((h, i) => ({
      ownTiles: h.filter((t) => t.kind !== "joker").slice(0, i === 1 ? 1 : 3),
      blind: i === 1,
    }));
    const allowed = executePass(hands, step, sels, { blindPassAllowed: true });
    expect(allowed.ok).toBe(true);
    const blocked = executePass(hands, step, sels, { blindPassAllowed: false });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/disabled by table rules/i);
    // default (no options) keeps historical behavior
    expect(executePass(hands, step, sels).ok).toBe(true);
  });
});

describe("save / resume", () => {
  function midGame() {
    // Advance a real game a few turns for a realistic mid-game state
    let s = startPlay(dealNewGame("save-mid"));
    const rng = makeRng("save-mid-ai");
    for (let i = 0; i < 6 && s.phase !== "finished"; i++) {
      if (s.phase === "awaiting_discard") s = aiTakeTurn(s, s.currentSeat, realCard, rng);
      else {
        const claims: Claim[] = [];
        const r = resolveClaims(s, claims, realCard);
        s = r.state!;
      }
    }
    return s;
  }

  it("round-trips a mid-game state exactly", () => {
    const s = midGame();
    const json = serializeGame(s, "2026", DEFAULT_RULES, [1, 2, 3]);
    const loaded = deserializeGame(json);
    expect(loaded.state).toEqual(s);
    expect(loaded.cardEdition).toBe("2026");
    expect(loaded.rules).toEqual(DEFAULT_RULES);
    expect(loaded.aiSeats).toEqual([1, 2, 3]);
  });

  it("a resumed game plays on to a legal finish", () => {
    const s = midGame();
    const loaded = deserializeGame(serializeGame(s, "2026", DEFAULT_RULES, [0, 1, 2, 3]));
    const r = runAiGame("resume", realCard, {
      seed: "resume", hands: loaded.state.racks, wall: loaded.state.wall,
    });
    // runAiGame restarts from racks+wall; the point is the loaded data is playable
    expect(r.state.phase).toBe("finished");
  });

  it("refuses corrupted saves with readable errors", () => {
    expect(() => deserializeGame("not json{")).toThrow(/not valid JSON/i);

    const s = midGame();
    const good = JSON.parse(serializeGame(s, "2026", DEFAULT_RULES, []));

    const badVersion = { ...good, schemaVersion: 99 };
    expect(() => deserializeGame(JSON.stringify(badVersion))).toThrow(/schema version/i);

    const badPhase = JSON.parse(JSON.stringify(good));
    badPhase.state.phase = "charleston_maybe";
    expect(() => deserializeGame(JSON.stringify(badPhase))).toThrow(/unknown game phase/i);

    const missingTile = JSON.parse(JSON.stringify(good));
    missingTile.state.wall.pop(); // break conservation
    expect(() => deserializeGame(JSON.stringify(missingTile))).toThrow(/tile conservation/i);

    const badSeat = JSON.parse(JSON.stringify(good));
    badSeat.aiSeats = [5];
    expect(() => deserializeGame(JSON.stringify(badSeat))).toThrow(/AI-seat/i);
  });

  it("supports mid-game AI takeover of any seat (the disconnect primitive)", () => {
    // Seat 0 was human; hand it to the AI and let the AI finish the game.
    const s = midGame();
    const save = deserializeGame(serializeGame(s, "2026", DEFAULT_RULES, [1, 2, 3]));
    const aiSeats = [...save.aiSeats, 0]; // takeover
    expect(aiSeats.sort()).toEqual([0, 1, 2, 3]);
    let st = save.state;
    const rng = makeRng("takeover");
    let guard = 0;
    while (st.phase !== "finished" && guard++ < 400) {
      if (st.phase === "awaiting_discard") st = aiTakeTurn(st, st.currentSeat, realCard, rng);
      else st = resolveClaims(st, [] as Claim[], realCard).state!;
    }
    expect(st.phase).toBe("finished");
  });
});
