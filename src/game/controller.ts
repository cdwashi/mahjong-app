/**
 * game/controller.ts — Orchestrates a full game for the UI.
 *
 * Pure TypeScript, no React: the controller owns the flow (Charleston
 * stages, whose turn, when the human must act, AI stepping) while the
 * engine owns legality. The UI renders `snapshot()` and calls the action
 * methods; `advance()` moves the game exactly ONE step so the UI controls
 * pacing/animation. Laura is seat 0 (East).
 */

import {
  Tile, tileKey, dealNewGame, Deal, Seat, SEATS,
  charlestonSchedule, executePass, executeCourtesy, CharlestonStep, PassSelection,
  startPlay, discard, resolveClaims, declareMahjSelf, exchangeJoker,
  GamePlayState, Claim, fullHandTiles,
  Card, matchCard, lightbulb, LightbulbRecommendation,
  aiConsiderClaim, aiTakeTurn, makeRng, Rng,
  TableRules, DEFAULT_RULES, serializeGame, deserializeGame, GroupKind, GROUP_SIZE,
} from "@/engine/index";

export const HUMAN: Seat = 0;

export type Stage =
  | "charleston_select" // human picks 0-3/3 tiles for the current pass
  | "charleston_second_vote" // continue to second Charleston?
  | "courtesy_select" // human picks 0-3 courtesy tiles
  | "human_turn" // awaiting the human's discard / Mahj / exchange
  | "human_claim" // an AI discarded; human may claim
  | "ai_thinking" // advance() will run one AI step
  | "finished";

export interface HumanClaimOption {
  label: string;
  claim: Claim;
}

export interface Snapshot {
  stage: Stage;
  state: GamePlayState | null;
  charleston: {
    step: CharlestonStep | null;
    stepNumber: number;
    totalSteps: number;
    hands: Tile[][] | null;
  };
  claimOptions: HumanClaimOption[];
  rules: TableRules;
  autopilot: boolean;
  seed: string;
}

export class GameController {
  private card: Card;
  private rules: TableRules;
  private rng: Rng;
  seed: string;

  private stage: Stage = "ai_thinking";
  private hands: Tile[][] | null = null; // charleston-phase hands
  private wallDeal: Deal | null = null;
  private schedule: CharlestonStep[] = [];
  private stepIdx = 0;
  private secondDecided = false;
  private state: GamePlayState | null = null;
  private claimOptions: HumanClaimOption[] = [];
  autopilot = false;

  constructor(card: Card, seed?: string, rules?: TableRules) {
    this.card = card;
    this.rules = rules ?? { ...DEFAULT_RULES };
    this.seed = seed ?? `game-${Date.now().toString(36)}`;
    this.rng = makeRng(this.seed + "-ctrl");
    const deal = dealNewGame(this.seed);
    this.wallDeal = deal;
    // Charleston operates on 13-tile hands; East's 14th is set aside and
    // returned after the Charleston (standard practice for simulators).
    this.hands = deal.hands.map((h) => h.slice());
    this.eastExtra = this.hands[0]!.pop()!;
    this.schedule = charlestonSchedule(false); // second added after the vote
    this.stage = "charleston_select";
  }
  private eastExtra: Tile | null = null;

  /* ---------------- snapshot ---------------- */

  snapshot(): Snapshot {
    return {
      stage: this.stage,
      state: this.state,
      charleston: {
        step: this.schedule[this.stepIdx] ?? null,
        stepNumber: this.stepIdx + 1,
        totalSteps: this.schedule.length,
        hands: this.hands,
      },
      claimOptions: this.claimOptions,
      rules: this.rules,
      autopilot: this.autopilot,
      seed: this.seed,
    };
  }

  getRules(): TableRules { return { ...this.rules }; }
  setRules(r: TableRules) { this.rules = { ...r }; }
  getCard(): Card { return this.card; }

  /* ---------------- charleston ---------------- */

  /** AI charleston picks: least-duplicated non-joker, non-flower tiles. */
  private aiCharlestonPick(hand: Tile[], n: number): Tile[] {
    const counts = new Map<string, number>();
    for (const t of hand) counts.set(tileKey(t), (counts.get(tileKey(t)) ?? 0) + 1);
    return hand
      .filter((t) => t.kind !== "joker")
      .sort((a, b) => {
        const ca = (counts.get(tileKey(a)) ?? 0) + (a.kind === "flower" ? 2 : 0);
        const cb = (counts.get(tileKey(b)) ?? 0) + (b.kind === "flower" ? 2 : 0);
        return ca - cb || this.rng() - 0.5;
      })
      .slice(0, n);
  }

  /** Human submits their pass for the current Charleston step. */
  submitPass(ownTiles: Tile[], blind: boolean): { ok: boolean; error?: string } {
    if (this.stage !== "charleston_select" || !this.hands) return { ok: false, error: "Not selecting." };
    const step = this.schedule[this.stepIdx]!;
    const selections: PassSelection[] = SEATS.map((seat) =>
      seat === HUMAN
        ? { ownTiles, blind }
        : { ownTiles: this.aiCharlestonPick(this.hands![seat]!, 3), blind: false },
    );
    const out = executePass(this.hands, step, selections, {
      blindPassAllowed: this.rules.blindPassAllowed,
    });
    if (!out.ok) return { ok: false, error: out.error };
    this.hands = out.hands!;
    this.stepIdx++;
    const next = this.schedule[this.stepIdx]!;
    if (next.phase === "courtesy") {
      if (!this.secondDecided && this.rules.secondCharlestonAllowed) {
        this.stage = "charleston_second_vote";
      } else {
        this.stage = "courtesy_select";
      }
    }
    return { ok: true };
  }

  /** Human votes on the optional second Charleston. AIs always agree. */
  voteSecondCharleston(continueOn: boolean) {
    if (this.stage !== "charleston_second_vote") return;
    this.secondDecided = true;
    if (continueOn) {
      this.schedule = charlestonSchedule(true);
      this.stage = "charleston_select"; // stepIdx already points at step 3
    } else {
      this.stage = "courtesy_select";
    }
  }

  /** Human courtesy selection; AIs offer 0-2 random-ish tiles. */
  submitCourtesy(want: number, tiles: Tile[]): { ok: boolean; error?: string } {
    if (this.stage !== "courtesy_select" || !this.hands) return { ok: false, error: "Not courtesy." };
    const selections = SEATS.map((seat) => {
      if (seat === HUMAN) return { want, tiles };
      const w = Math.floor(this.rng() * 3);
      return { want: w, tiles: this.aiCharlestonPick(this.hands![seat]!, w) };
    });
    const out = executeCourtesy(this.hands, selections);
    if (!out.ok) return { ok: false, error: out.error };
    // Charleston complete → return East's 14th tile and start play.
    const finalHands = out.hands!.map((h) => h.slice());
    finalHands[0]!.push(this.eastExtra!);
    const deal: Deal = { seed: this.seed, hands: finalHands, wall: this.wallDeal!.wall };
    this.state = startPlay(deal);
    this.hands = null;
    this.stage = "human_turn"; // East (Laura) discards first
    return { ok: true };
  }

  /* ---------------- play phase ---------------- */

  /** Human actions (only valid during human_turn). */
  humanDiscard(tile: Tile): { ok: boolean; error?: string } {
    if (this.stage !== "human_turn" || !this.state) return { ok: false, error: "Not your turn." };
    const r = discard(this.state, HUMAN, tile);
    if (!r.ok) return { ok: false, error: r.error };
    this.state = r.state!;
    // AI-only claim window (humans can't claim their own discard).
    const claims: Claim[] = [];
    for (const seat of SEATS) {
      if (seat === HUMAN) continue;
      const c = aiConsiderClaim(this.state, seat, this.card);
      if (c) claims.push(c);
    }
    const res = resolveClaims(this.state, claims, this.card);
    this.state = res.state!;
    this.syncStage();
    return { ok: true };
  }

  humanDeclareMahj(handId: string): { ok: boolean; error?: string } {
    if (this.stage !== "human_turn" || !this.state) return { ok: false, error: "Not your turn." };
    const r = declareMahjSelf(this.state, HUMAN, handId, this.card);
    if (!r.ok) return { ok: false, error: r.error };
    this.state = r.state!;
    this.syncStage();
    return { ok: true };
  }

  humanExchangeJoker(natural: Tile, targetSeat: Seat, exposureIndex: number) {
    if (this.stage !== "human_turn" || !this.state) return { ok: false, error: "Not your turn." };
    const r = exchangeJoker(this.state, HUMAN, natural, targetSeat, exposureIndex);
    if (!r.ok) return { ok: false, error: r.error };
    this.state = r.state!;
    return { ok: true };
  }

  /** Hands the human could win RIGHT NOW (self-drawn) — for the Mahj button. */
  humanWinningHands(): string[] {
    if (!this.state) return [];
    return matchCard(fullHandTiles(this.state, HUMAN), this.card)
      .filter((m) => {
        const h = this.card.hands.find((x) => x.id === m.handId)!;
        return !h.concealed || this.state!.exposures[HUMAN]!.length === 0;
      })
      .map((m) => m.handId);
  }

  /** Resolve the human's claim decision (or null = pass). */
  humanResolveClaim(claim: Claim | null) {
    if (this.stage !== "human_claim" || !this.state) return;
    const claims: Claim[] = claim ? [claim] : [];
    for (const seat of SEATS) {
      if (seat === HUMAN) continue;
      const c = aiConsiderClaim(this.state, seat, this.card);
      if (c) claims.push(c);
    }
    const r = resolveClaims(this.state, claims, this.card);
    this.state = r.state!;
    this.claimOptions = [];
    this.syncStage();
  }

  /** Advance exactly one AI step. UI calls this on a timer for pacing. */
  advance() {
    if (!this.state || this.stage === "finished") return;
    if (this.stage !== "ai_thinking") {
      if (!(this.autopilot && (this.stage === "human_turn" || this.stage === "human_claim"))) return;
    }
    if (this.stage === "human_claim" && this.autopilot) {
      this.humanResolveClaim(aiConsiderClaim(this.state, HUMAN, this.card));
      return;
    }
    const seat = this.state.currentSeat;
    if (this.state.phase === "awaiting_discard") {
      this.state = aiTakeTurn(this.state, seat, this.card, this.rng);
      this.syncStage();
    } else if (this.state.phase === "claim_window") {
      this.openClaimsOrResolve();
    }
  }

  /** After any state change: figure out what the UI should show next. */
  private syncStage() {
    const s = this.state!;
    if (s.phase === "finished") { this.stage = "finished"; return; }
    if (s.phase === "claim_window") { this.openClaimsOrResolve(); return; }
    // awaiting_discard
    if (s.currentSeat === HUMAN && !s.deadSeats.includes(HUMAN) && !this.autopilot) {
      this.stage = "human_turn";
    } else {
      this.stage = "ai_thinking";
    }
  }

  private openClaimsOrResolve() {
    const s = this.state!;
    if (!s.pending) { this.syncStage(); return; }
    // Human claim options (only when an AI discarded and human is live).
    if (s.pending.by !== HUMAN && !s.deadSeats.includes(HUMAN) && !this.autopilot) {
      const opts = this.computeHumanClaimOptions();
      if (opts.length > 0) {
        this.claimOptions = opts;
        this.stage = "human_claim";
        return;
      }
    }
    // Otherwise: AI claims only.
    const claims: Claim[] = [];
    for (const seat of SEATS) {
      if (seat === HUMAN && !this.autopilot) continue;
      const c = aiConsiderClaim(s, seat, this.card);
      if (c) claims.push(c);
    }
    const r = resolveClaims(s, claims, this.card);
    this.state = r.state!;
    this.syncStage();
  }

  private computeHumanClaimOptions(): HumanClaimOption[] {
    const s = this.state!;
    const t = s.pending!.tile;
    const opts: HumanClaimOption[] = [];
    // Mahj?
    const wins = matchCard(fullHandTiles(s, HUMAN, t), this.card).filter((m) => {
      const h = this.card.hands.find((x) => x.id === m.handId)!;
      return !h.concealed || s.exposures[HUMAN]!.length === 0;
    });
    for (const w of wins.slice(0, 2)) {
      const h = this.card.hands.find((x) => x.id === w.handId)!;
      opts.push({ label: `MAHJ — ${h.name} (${h.value})`, claim: { seat: HUMAN, type: "mahj", handId: h.id } });
    }
    // Exposures?
    if (t.kind !== "joker") {
      const k = tileKey(t);
      const naturals = s.racks[HUMAN]!.filter((x) => tileKey(x) === k).length;
      const jokers = s.racks[HUMAN]!.filter((x) => x.kind === "joker").length;
      for (const kind of ["pung", "kong", "quint", "sextet"] as GroupKind[]) {
        const n = GROUP_SIZE[kind];
        if (naturals >= 1 && naturals + jokers >= n - 1) {
          const jk = Math.max(0, n - 1 - naturals);
          opts.push({
            label: `Expose ${kind} (${n})${jk ? ` using ${jk} joker${jk > 1 ? "s" : ""}` : ""}`,
            claim: { seat: HUMAN, type: "exposure", kind, jokersFromRack: jk },
          });
        }
      }
    }
    return opts;
  }

  /* ---------------- lightbulb / save / takeover ---------------- */

  lightbulb(): LightbulbRecommendation | null {
    if (!this.state || !this.rules.lightbulbEnabled) return null;
    return lightbulb(this.state, HUMAN, this.card);
  }

  setAutopilot(on: boolean) {
    if (!this.rules.aiTakeoverAllowed) return;
    this.autopilot = on;
    if (this.state) this.syncStage();
  }

  save(): string | null {
    if (!this.state) return null; // charleston-phase saves out of scope for v1
    return serializeGame(this.state, this.card.edition, this.rules, this.autopilot ? [0, 1, 2, 3] : [1, 2, 3]);
  }

  static resume(json: string, card: Card): GameController {
    const saved = deserializeGame(json);
    const c = new GameController(card, "resumed-" + Date.now().toString(36), saved.rules);
    c.state = saved.state;
    c.hands = null;
    c.autopilot = saved.aiSeats.includes(HUMAN);
    c.syncStage();
    return c;
  }
}
