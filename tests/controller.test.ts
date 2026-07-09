import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { GameController, HUMAN } from "../src/game/controller";
import { loadCard } from "../src/engine/card/schema";
import { DEFAULT_RULES } from "../src/engine/gameplay/settings";
import { Tile } from "../src/engine/tiles";

const card = loadCard(JSON.parse(fs.readFileSync("data/nmjl-card-2026.json", "utf8")));
const pick3 = (hand: Tile[]) => hand.filter((t) => t.kind !== "joker").slice(0, 3);

function throughCharleston(c: GameController): void {
  // First charleston (3 passes), decline second, courtesy 0.
  for (let i = 0; i < 3; i++) {
    const snap = c.snapshot();
    const r = c.submitPass(pick3(snap.charleston.hands![HUMAN]!), false);
    expect(r.ok).toBe(true);
  }
  if (c.snapshot().stage === "charleston_second_vote") c.voteSecondCharleston(false);
  const r = c.submitCourtesy(0, []);
  expect(r.ok).toBe(true);
}

describe("GameController", () => {
  it("runs the charleston flow and hands East 14 tiles for the opening discard", () => {
    const c = new GameController(card, "ctrl-1");
    expect(c.snapshot().stage).toBe("charleston_select");
    throughCharleston(c);
    const snap = c.snapshot();
    expect(snap.stage).toBe("human_turn");
    expect(snap.state!.racks[HUMAN]!.length).toBe(14);
    expect(snap.state!.wall.length).toBe(99);
  });

  it("optional second charleston extends the schedule to 7 steps", () => {
    const c = new GameController(card, "ctrl-2");
    for (let i = 0; i < 3; i++) c.submitPass(pick3(c.snapshot().charleston.hands![HUMAN]!), false);
    expect(c.snapshot().stage).toBe("charleston_second_vote");
    c.voteSecondCharleston(true);
    expect(c.snapshot().charleston.totalSteps).toBe(7);
    for (let i = 0; i < 3; i++) {
      const r = c.submitPass(pick3(c.snapshot().charleston.hands![HUMAN]!), false);
      expect(r.ok).toBe(true);
    }
    expect(c.snapshot().stage).toBe("courtesy_select");
  });

  it("jokers cannot be passed through the controller either", () => {
    const c = new GameController(card, "ctrl-3");
    const hand = c.snapshot().charleston.hands![HUMAN]!;
    const withJoker: Tile[] = [{ kind: "joker" }, ...pick3(hand).slice(0, 2)];
    const r = c.submitPass(withJoker, false);
    expect(r.ok).toBe(false);
  });

  it("human discard flows through AI claims and stepping reaches the human again or ends", () => {
    const c = new GameController(card, "ctrl-4");
    throughCharleston(c);
    const rack = c.snapshot().state!.racks[HUMAN]!;
    expect(c.humanDiscard(rack[0]!).ok).toBe(true);
    let guard = 0;
    while (!["human_turn", "human_claim", "finished"].includes(c.snapshot().stage) && guard++ < 300) {
      c.advance();
    }
    expect(guard).toBeLessThan(300);
  });

  it("autopilot (AI takeover) plays the human seat to a finish", () => {
    const c = new GameController(card, "ctrl-5");
    throughCharleston(c);
    c.setAutopilot(true);
    let guard = 0;
    while (c.snapshot().stage !== "finished" && guard++ < 900) c.advance();
    expect(c.snapshot().stage).toBe("finished");
    expect(["mahj", "wall_game"]).toContain(c.snapshot().state!.result!.kind);
  });

  it("takeover can be disabled by table rules", () => {
    const c = new GameController(card, "ctrl-6", { ...DEFAULT_RULES, aiTakeoverAllowed: false });
    throughCharleston(c);
    c.setAutopilot(true);
    expect(c.snapshot().autopilot).toBe(false);
  });

  it("save/resume round-trips mid-game and stays playable", () => {
    const c = new GameController(card, "ctrl-7");
    throughCharleston(c);
    const rack = c.snapshot().state!.racks[HUMAN]!;
    c.humanDiscard(rack[0]!);
    const json = c.save();
    expect(json).not.toBeNull();
    const c2 = GameController.resume(json!, card);
    expect(c2.snapshot().state).toEqual(c.snapshot().state);
    c2.setAutopilot(true);
    let guard = 0;
    while (c2.snapshot().stage !== "finished" && guard++ < 900) c2.advance();
    expect(c2.snapshot().stage).toBe("finished");
  });

  it("lightbulb is gated by table rules", () => {
    const c = new GameController(card, "ctrl-8", { ...DEFAULT_RULES, lightbulbEnabled: false });
    throughCharleston(c);
    expect(c.lightbulb()).toBeNull();
  });
});
