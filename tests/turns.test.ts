import { describe, it, expect } from "vitest";
import { Tile, Suit } from "../src/engine/tiles.js";
import {
  startPlay, discard, resolveClaims, exchangeJoker, declareMahjSelf,
  declareDead, GamePlayState, fullHandTiles,
} from "../src/engine/gameplay/turns.js";
import { getPracticeCard } from "../src/engine/index.js";
import { Deal } from "../src/engine/wall.js";

const card = getPracticeCard();
const B = (n: number): Tile => ({ kind: "suit", suit: "B", num: n });
const S = (suit: Suit, n: number): Tile => ({ kind: "suit", suit, num: n });
const J: Tile = { kind: "joker" };
const FL: Tile = { kind: "flower" };
const W = (d: "N"|"E"|"W"|"S"): Tile => ({ kind: "wind", dir: d });

/** Hand-built deal: rigged racks + a tiny known wall for deterministic tests. */
function riggedDeal(racks: Tile[][], wall: Tile[]): Deal {
  return { seed: "rigged", hands: racks.map((r) => r.slice()), wall: wall.slice() };
}
const junk13 = (): Tile[] => [
  S("B",1),S("B",2),S("B",3),S("C",4),S("C",5),S("C",6),
  S("D",7),S("D",8),S("D",9),W("N"),W("E"),W("S"),FL,
];

describe("turn loop basics", () => {
  it("East starts awaiting discard; discard opens claim window; no claims → next seat draws", () => {
    const deal = riggedDeal(
      [[...junk13(), B(5)], junk13(), junk13(), junk13()],
      [B(9), B(8)],
    );
    let s = startPlay(deal);
    expect(s.phase).toBe("awaiting_discard");
    expect(s.currentSeat).toBe(0);

    const d = discard(s, 0, B(5));
    expect(d.ok).toBe(true);
    expect(d.state!.phase).toBe("claim_window");

    const r = resolveClaims(d.state!, [], card);
    expect(r.ok).toBe(true);
    expect(r.state!.currentSeat).toBe(1);
    expect(r.state!.phase).toBe("awaiting_discard");
    expect(r.state!.racks[1]!.length).toBe(14); // drew
    expect(r.state!.discardPile.length).toBe(1);
    expect(r.state!.wall.length).toBe(1);
  });

  it("rejects out-of-turn and not-in-rack discards", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], []);
    const s = startPlay(deal);
    expect(discard(s, 1, B(5)).ok).toBe(false);
    expect(discard(s, 0, S("D", 1)).ok).toBe(false);
  });

  it("wall exhaustion on a draw ends in a wall game", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], []);
    let s = startPlay(deal);
    const d = discard(s, 0, B(5));
    const r = resolveClaims(d.state!, [], card);
    expect(r.state!.phase).toBe("finished");
    expect(r.state!.result!.kind).toBe("wall_game");
  });
});

describe("exposure claims", () => {
  it("claims a discard into a kong (2 naturals + 1 joker + discard) and turn jumps", () => {
    const seat2 = [...junk13().slice(0, 10), B(5), B(5), J];
    const deal = riggedDeal(
      [[...junk13(), B(5)], junk13(), seat2, junk13()],
      [B(9)],
    );
    let s = startPlay(deal);
    s = discard(s, 0, B(5)).state!;
    const r = resolveClaims(s, [{ seat: 2, type: "exposure", kind: "kong", jokersFromRack: 1 }], card);
    expect(r.ok).toBe(true);
    const st = r.state!;
    expect(st.currentSeat).toBe(2);
    expect(st.phase).toBe("awaiting_discard");
    expect(st.exposures[2]!.length).toBe(1);
    expect(st.exposures[2]![0]!.kind).toBe("kong");
    expect(st.exposures[2]![0]!.tiles.filter((t) => t.kind === "joker").length).toBe(1);
    // rack 13 - 3 used = 10; rack + exposure = 14 → must discard next
    expect(st.racks[2]!.length).toBe(10);
  });

  it("a failed exposure (not enough naturals) falls through to draw", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], [B(9)]);
    let s = startPlay(deal);
    s = discard(s, 0, B(5)).state!;
    const r = resolveClaims(s, [{ seat: 2, type: "exposure", kind: "pung", jokersFromRack: 0 }], card);
    expect(r.ok).toBe(true);
    expect(r.state!.exposures[2]!.length).toBe(0);
    expect(r.state!.currentSeat).toBe(1); // normal turn order resumed
  });
});

describe("claim precedence", () => {
  it("Mahj beats exposure; nearest seat wins ties", () => {
    // Seat 3 can win pr-even-1 (222 4444 666 8888 in Bams) on the discarded B8
    const winnerRack = [B(2),B(2),B(2),B(4),B(4),B(4),B(4),B(6),B(6),B(6),B(8),B(8),B(8)];
    const exposer = [...junk13().slice(0, 11), B(8), B(8)];
    const deal = riggedDeal(
      [[...junk13(), B(8)], junk13(), exposer, winnerRack],
      [B(9)],
    );
    let s = startPlay(deal);
    s = discard(s, 0, B(8)).state!;
    const r = resolveClaims(s, [
      { seat: 2, type: "exposure", kind: "pung", jokersFromRack: 0 },
      { seat: 3, type: "mahj", handId: "pr-even-1" },
    ], card);
    expect(r.ok).toBe(true);
    const st = r.state!;
    expect(st.phase).toBe("finished");
    expect(st.result!.kind).toBe("mahj");
    expect(st.result!.winner).toBe(3);
    // hand is all naturals → JOKERLESS double: 25 → 50 base.
    // Discarder (0) pays double base = 100; others 50; winner +200.
    expect(st.result!.payouts!.find((p) => p.seat === 0)!.delta).toBe(-100);
    expect(st.result!.payouts!.find((p) => p.seat === 3)!.delta).toBe(200);
  });

  it("a FALSE Mahj claim makes the hand dead and resolution continues", () => {
    const exposer = [...junk13().slice(0, 11), B(8), B(8)];
    const deal = riggedDeal(
      [[...junk13(), B(8)], junk13(), exposer, junk13()],
      [B(9)],
    );
    let s = startPlay(deal);
    s = discard(s, 0, B(8)).state!;
    const r = resolveClaims(s, [
      { seat: 3, type: "mahj", handId: "pr-even-1" }, // junk rack — false
      { seat: 2, type: "exposure", kind: "pung", jokersFromRack: 0 },
    ], card);
    expect(r.ok).toBe(true);
    const st = r.state!;
    expect(st.deadSeats).toContain(3);
    expect(st.phase).toBe("awaiting_discard");
    expect(st.currentSeat).toBe(2); // exposure still succeeded
    expect(st.exposures[2]!.length).toBe(1);
  });
});

describe("joker exchange", () => {
  it("swaps a rack natural for anyone's exposed joker on your turn", () => {
    const seat2 = [...junk13().slice(0, 10), B(5), B(5), J];
    const seat3 = [...junk13().slice(0, 12), B(5)]; // holds the matching natural
    const deal = riggedDeal(
      [[...junk13(), B(5)], junk13(), seat2, seat3],
      [B(9), B(9), B(9)],
    );
    let s = startPlay(deal);
    s = discard(s, 0, B(5)).state!;
    s = resolveClaims(s, [{ seat: 2, type: "exposure", kind: "kong", jokersFromRack: 1 }], card).state!;
    // seat 2 discards junk; nobody claims; seat 3 draws and is current
    s = discard(s, 2, s.racks[2]![0]!).state!;
    s = resolveClaims(s, [], card).state!;
    expect(s.currentSeat).toBe(3);

    const x = exchangeJoker(s, 3, B(5), 2, 0);
    expect(x.ok).toBe(true);
    const st = x.state!;
    expect(st.racks[3]!.some((t) => t.kind === "joker")).toBe(true);
    expect(st.exposures[2]![0]!.tiles.every((t) => t.kind !== "joker")).toBe(true);
  });

  it("rejects exchange with a non-matching natural or off-turn", () => {
    const seat2 = [...junk13().slice(0, 10), B(5), B(5), J];
    const deal = riggedDeal(
      [[...junk13(), B(5)], junk13(), seat2, junk13()],
      [B(9), B(9)],
    );
    let s = startPlay(deal);
    s = discard(s, 0, B(5)).state!;
    s = resolveClaims(s, [{ seat: 2, type: "exposure", kind: "kong", jokersFromRack: 1 }], card).state!;
    // it's seat 2's turn; seat 3 may not exchange
    expect(exchangeJoker(s, 3, B(5), 2, 0).ok).toBe(false);
    // seat 2 offering a WRONG natural
    expect(exchangeJoker(s, 2, B(1), 2, 0).ok).toBe(false);
  });
});

describe("self-drawn Mahj and dead hands", () => {
  it("valid self-drawn Mahj: everyone pays double; jokerless doubles stack", () => {
    // Seat 0 dealt 14 that already match pr-even-1, jokerless
    const winner = [B(2),B(2),B(2),B(4),B(4),B(4),B(4),B(6),B(6),B(6),B(8),B(8),B(8),B(8)];
    const deal = riggedDeal([winner, junk13(), junk13(), junk13()], [B(9)]);
    const s = startPlay(deal);
    const r = declareMahjSelf(s, 0, "pr-even-1", card);
    expect(r.ok).toBe(true);
    const st = r.state!;
    expect(st.result!.kind).toBe("mahj");
    // jokerless 25→50, self-drawn: all pay 100; winner +300
    expect(st.result!.payouts!.find((p) => p.seat === 0)!.delta).toBe(300);
  });

  it("false self-declared Mahj: hand dead, next live seat draws", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], [B(9)]);
    const s = startPlay(deal);
    const r = declareMahjSelf(s, 0, "pr-even-1", card);
    expect(r.ok).toBe(true);
    const st = r.state!;
    expect(st.deadSeats).toContain(0);
    expect(st.currentSeat).toBe(1);
    expect(st.racks[1]!.length).toBe(14);
  });

  it("dead seats are skipped in turn order and cannot act", () => {
    const deal = riggedDeal(
      [[...junk13(), B(5)], junk13(), junk13(), junk13()],
      [B(9), B(8)],
    );
    let s = startPlay(deal);
    s = declareDead(s, 1, "wrong tile count").state!;
    s = discard(s, 0, B(5)).state!;
    const r = resolveClaims(s, [], card);
    expect(r.state!.currentSeat).toBe(2); // seat 1 skipped
    expect(discard(r.state!, 1, junk13()[0]!).ok).toBe(false);
  });

  it("three dead hands ends the game as a wall game", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], [B(9)]);
    let s = startPlay(deal);
    s = declareDead(s, 1, "x").state!;
    s = declareDead(s, 2, "x").state!;
    const r = declareDead(s, 3, "x");
    expect(r.state!.phase).toBe("finished");
    expect(r.state!.result!.kind).toBe("wall_game");
  });

  it("concealed hands with exposures cannot Mahj (rule carried through the loop)", () => {
    // Seat 0 has all tiles of concealed pr-sp-1 but ALSO an exposure on record
    const rack = [B(1),B(1),B(3),B(3),B(5),B(5),B(7),B(7),B(9),B(9),FL,FL];
    const deal = riggedDeal([[...rack, S("D",1), S("D",1)], junk13(), junk13(), junk13()], [B(9)]);
    let s = startPlay(deal);
    // fake an exposure for seat 0 by state surgery via declareDead-free path:
    s = { ...s, exposures: [[{ kind: "pung", tileKey: "DR", tiles: [
      { kind: "dragon", color: "R" }, { kind: "dragon", color: "R" }, { kind: "dragon", color: "R" },
    ] }], [], [], []], racks: [
      // rack shrinks by 3 to keep counts honest: 14 - 3 = 11 concealed
      [B(1),B(1),B(3),B(3),B(5),B(5),B(7),B(7),B(9),B(9),FL], s.racks[1]!, s.racks[2]!, s.racks[3]!,
    ] } as GamePlayState;
    // full hand = 11 rack + 3 exposed = 14, but pr-sp-1 is concealed → dead
    const r = declareMahjSelf(s, 0, "pr-sp-1", card);
    expect(r.ok).toBe(true);
    expect(r.state!.deadSeats).toContain(0);
  });

  it("fullHandTiles combines rack + exposures (+ claimed tile)", () => {
    const deal = riggedDeal([[...junk13(), B(5)], junk13(), junk13(), junk13()], []);
    const s = startPlay(deal);
    expect(fullHandTiles(s, 0).length).toBe(14);
    expect(fullHandTiles(s, 1, B(1)).length).toBe(14);
  });
});
