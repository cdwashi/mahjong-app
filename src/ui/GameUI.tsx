"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { GameController, HUMAN, type Snapshot } from "@/game/controller";
import { TileFace, tileLabel } from "@/ui/TileFace";
import { SettingsDialog, CardManager, Tutorial } from "@/ui/dialogs";
import type { Tile } from "@/engine/tiles";
import { tileKey } from "@/engine/tiles";
import { loadCard, type Card } from "@/engine/card/schema";
import { DEFAULT_RULES, type TableRules } from "@/engine/gameplay/settings";
import type { Seat } from "@/engine/wall";
import bundledCard from "@/data/nmjl-card-2026.json";

const SEAT_NAMES = ["Laura (East)", "South (AI)", "West (AI)", "North (AI)"];
const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export default function GameUI() {
  const [card, setCard] = useState<Card>(() => {
    const saved = ls.get("mahj-card");
    if (saved) { try { return loadCard(JSON.parse(saved)); } catch { /* fall through */ } }
    return loadCard(bundledCard);
  });
  const [rules, setRules] = useState<TableRules>(() => {
    const saved = ls.get("mahj-rules");
    if (saved) { try { return { ...DEFAULT_RULES, ...JSON.parse(saved) }; } catch { /* fall through */ } }
    return { ...DEFAULT_RULES };
  });
  const ctrlRef = useRef<GameController | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<number[]>([]); // rack indices
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [bulbOpen, setBulbOpen] = useState(false);
  const [exchangeMode, setExchangeMode] = useState(false);
  const [dialog, setDialog] = useState<"settings" | "cards" | "tutorial" | null>(
    () => (ls.get("mahj-tutorial-seen") ? null : "tutorial"),
  );
  const [claimLeft, setClaimLeft] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    const c = ctrlRef.current;
    if (!c) return;
    setSnap(c.snapshot());
    const save = c.save();
    if (save) ls.set("mahj-autosave", save);
  }, []);

  const newGame = useCallback((seed?: string) => {
    ctrlRef.current = new GameController(card, seed, rules);
    ls.del("mahj-autosave");
    setSelected([]); setConfirmArmed(false); setBulbOpen(false); setExchangeMode(false);
    refresh();
  }, [card, rules, refresh]);

  useEffect(() => {
    const auto = ls.get("mahj-autosave");
    if (auto) {
      try { ctrlRef.current = GameController.resume(auto, card); refresh(); return; }
      catch { /* corrupted or stale autosave: start fresh */ }
    }
    newGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // AI pacing: one engine step every 600ms while the AI is up (or autopilot).
  useEffect(() => {
    const id = setInterval(() => {
      const c = ctrlRef.current;
      if (!c) return;
      const s = c.snapshot();
      if (s.stage === "ai_thinking" || (c.autopilot && s.stage !== "finished")) {
        c.advance(); refresh();
      }
    }, 600);
    return () => clearInterval(id);
  }, [refresh]);

  // Claim-window countdown for the human.
  useEffect(() => {
    if (snap?.stage !== "human_claim") return;
    setClaimLeft(rules.claimWindowSeconds);
    const id = setInterval(() => {
      setClaimLeft((t) => {
        if (t <= 1) { ctrlRef.current?.humanResolveClaim(null); refresh(); return 0; }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [snap?.stage, rules.claimWindowSeconds, refresh]);

  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 2600); return () => clearTimeout(id); }, [toast]);

  if (!snap) return null;
  const c = ctrlRef.current!;
  const st = snap.state;

  /* ---------- charleston UI ---------- */
  const charleston = snap.stage === "charleston_select" || snap.stage === "charleston_second_vote" || snap.stage === "courtesy_select";
  const charlestonHand = snap.charleston.hands?.[HUMAN] ?? [];
  const toggleSel = (i: number, max: number) =>
    setSelected((cur) => cur.includes(i) ? cur.filter((x) => x !== i) : cur.length < max ? [...cur, i] : cur);

  const submitPass = (blind: boolean) => {
    const tiles = selected.map((i) => charlestonHand[i]!);
    const r = c.submitPass(tiles, blind);
    if (!r.ok) { setToast(r.error ?? "Invalid pass"); return; }
    setSelected([]); refresh();
  };
  const submitCourtesy = () => {
    const tiles = selected.map((i) => charlestonHand[i]!);
    const r = c.submitCourtesy(tiles.length, tiles);
    if (!r.ok) { setToast(r.error ?? "Invalid courtesy"); return; }
    setSelected([]); refresh();
  };

  /* ---------- play UI ---------- */
  const rack = st?.racks[HUMAN] ?? [];
  const myTurn = snap.stage === "human_turn";
  const selTile: Tile | null = selected.length === 1 && st ? rack[selected[0]!] ?? null : null;
  const winningHands = myTurn ? c.humanWinningHands() : [];

  const doDiscard = () => {
    if (!selTile) return;
    if (rules.discardConfirmation && !confirmArmed) { setConfirmArmed(true); return; }
    setConfirmArmed(false);
    const r = c.humanDiscard(selTile);
    if (!r.ok) { setToast(r.error ?? "Cannot discard"); return; }
    setSelected([]); setExchangeMode(false); refresh();
  };

  const exchangeTargets = (() => {
    if (!st || !selTile || selTile.kind === "joker") return [];
    const k = tileKey(selTile);
    const out: Array<{ seat: Seat; index: number; label: string }> = [];
    st.exposures.forEach((exps, seat) => {
      exps.forEach((e, index) => {
        if (e.tileKey === k && e.tiles.some((t) => t.kind === "joker")) {
          out.push({ seat: seat as Seat, index, label: `${SEAT_NAMES[seat]}'s ${e.kind}` });
        }
      });
    });
    return out;
  })();

  const bulb = bulbOpen && myTurn ? c.lightbulb() : null;
  const keepSet = new Set(bulb?.top?.keepKeys ?? []);

  return (
    <div className="table">
      {/* -------- header -------- */}
      <header className="topbar">
        <h1>American Mah Jongg</h1>
        <span className="muted">Card {card.edition} · {card.hands.length} hands · seed {snap.seed}</span>
        <span className="spacer" />
        <button className="btn" onClick={() => newGame()}>New game</button>
        <button className="btn" onClick={() => setDialog("settings")}>Rules</button>
        <button className="btn" onClick={() => setDialog("cards")}>Cards</button>
        <button className="btn" onClick={() => setDialog("tutorial")}>Tutorial</button>
        <button className="btn" onClick={() => {
          const s = c.save();
          if (!s) { setToast("Saving is available once play begins"); return; }
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([s], { type: "application/json" }));
          a.download = "mahjong-save.json"; a.click(); URL.revokeObjectURL(a.href);
        }}>Save</button>
        <button className="btn" onClick={() => fileRef.current?.click()}>Load</button>
        <input ref={fileRef} type="file" accept=".json" style={{ display: "none" }} onChange={(e) => {
          const f = e.target.files?.[0]; if (!f) return;
          const rd = new FileReader();
          rd.onload = () => {
            try { ctrlRef.current = GameController.resume(String(rd.result), card); refresh(); setToast("Game loaded"); }
            catch (err) { setToast(err instanceof Error ? err.message : "Could not load save"); }
          };
          rd.readAsText(f); e.target.value = "";
        }} />
        {rules.aiTakeoverAllowed && st && snap.stage !== "finished" && (
          <button className={`btn ${snap.autopilot ? "primary" : ""}`}
            onClick={() => { c.setAutopilot(!snap.autopilot); refresh(); }}>
            {snap.autopilot ? "Resume control" : "Autopilot"}
          </button>
        )}
      </header>

      {/* -------- charleston -------- */}
      {charleston && (
        <section className="panel charleston" aria-label="Charleston">
          {snap.stage === "charleston_second_vote" ? (
            <>
              <h2>Continue to a second Charleston?</h2>
              <p className="muted">Left, across, then right — any player may decline. The AIs are happy either way.</p>
              <div className="row">
                <button className="btn primary" onClick={() => { c.voteSecondCharleston(true); refresh(); }}>Yes, keep passing</button>
                <button className="btn" onClick={() => { c.voteSecondCharleston(false); refresh(); }}>No, go to courtesy</button>
              </div>
            </>
          ) : snap.stage === "courtesy_select" ? (
            <>
              <h2>Courtesy pass — offer 0–3 tiles across</h2>
              <p className="muted">You exchange the LESSER of what you and West each want.</p>
              <div className="row wrap">
                {charlestonHand.map((t, i) => (
                  <TileFace key={i} tile={t} width={40} selected={selected.includes(i)} onClick={() => toggleSel(i, 3)} />
                ))}
              </div>
              <button className="btn primary" onClick={submitCourtesy}>Offer {selected.length} tile{selected.length === 1 ? "" : "s"}</button>
            </>
          ) : (
            <>
              <h2>
                Charleston {snap.charleston.stepNumber} of {snap.charleston.totalSteps - 1}: pass {String(snap.charleston.step?.direction).toUpperCase()}
              </h2>
              <p className="muted">Select 3 tiles (jokers can never be passed).{snap.charleston.step?.blindAllowed && rules.blindPassAllowed ? " Blind pass: select 0–2 and the rest is topped up unseen from the incoming pass." : ""}</p>
              <div className="row wrap">
                {charlestonHand.map((t, i) => (
                  <TileFace key={i} tile={t} width={40} selected={selected.includes(i)} onClick={() => toggleSel(i, 3)} />
                ))}
              </div>
              <div className="row">
                <button className="btn primary" disabled={selected.length !== 3} onClick={() => submitPass(false)}>Pass 3</button>
                {snap.charleston.step?.blindAllowed && rules.blindPassAllowed && (
                  <button className="btn" disabled={selected.length > 2} onClick={() => submitPass(true)}>Pass blind ({selected.length} + {3 - selected.length} unseen)</button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* -------- board -------- */}
      {st && !charleston && (
        <main className="board">
          <div className="opponents">
            {[2, 1, 3].map((seat) => (
              <div key={seat} className={`opp ${st.currentSeat === seat && st.phase !== "finished" ? "active" : ""} ${st.deadSeats.includes(seat as Seat) ? "dead" : ""}`}>
                <span className="opp-name">{SEAT_NAMES[seat]}{st.deadSeats.includes(seat as Seat) ? " — DEAD" : ""}</span>
                <div className="row tight">
                  {st.racks[seat]!.map((_, i) => <TileFace key={i} back width={22} />)}
                </div>
                <div className="row tight">
                  {st.exposures[seat]!.map((e, i) => (
                    <span key={i} className="exposure">
                      {e.tiles.map((t, j) => <TileFace key={j} tile={t} width={24} />)}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="center">
            <div className="pool" aria-label="Discard pool">
              {st.discardPile.slice(-24).map((t, i) => <TileFace key={i} tile={t} width={30} />)}
              {st.pending && <span className="pending"><TileFace tile={st.pending.tile} width={34} selected /></span>}
            </div>
            <div className="wallinfo">
              Wall: {st.wall.length} tiles · {st.phase === "finished" ? "Game over" : `${SEAT_NAMES[st.currentSeat]} to act`}
            </div>
          </div>

          {/* claim bar */}
          {snap.stage === "human_claim" && st.pending && (
            <section className="panel claimbar" aria-label="Claim window">
              <span><b>{SEAT_NAMES[st.pending.by]}</b> discarded <b>{tileLabel(st.pending.tile)}</b> — claim it? ({claimLeft}s)</span>
              <div className="row wrap">
                {snap.claimOptions.map((o, i) => (
                  <button key={i} className={`btn ${o.claim.type === "mahj" ? "primary" : ""}`}
                    onClick={() => { c.humanResolveClaim(o.claim); refresh(); }}>{o.label}</button>
                ))}
                <button className="btn" onClick={() => { c.humanResolveClaim(null); refresh(); }}>Pass</button>
              </div>
            </section>
          )}

          {/* result */}
          {snap.stage === "finished" && st.result && (
            <section className="panel result">
              <h2>{st.result.kind === "wall_game" ? "Wall game — nobody pays" :
                `MAHJ! ${SEAT_NAMES[st.result.winner!]} wins with ${card.hands.find(h => h.id === st.result!.handId)?.name}`}</h2>
              {st.result.payouts && (
                <p>{st.result.payouts.map((p) => `${SEAT_NAMES[p.seat]}: ${p.delta > 0 ? "+" : ""}${p.delta}`).join(" · ")}</p>
              )}
              <button className="btn primary" onClick={() => newGame()}>Play again</button>
            </section>
          )}

          {/* lightbulb */}
          {bulb && (
            <section className="panel bulb" aria-label="Lightbulb recommendations">
              <h2>💡 Lightbulb</h2>
              {bulb.top ? (
                <>
                  <p><b>Top pick: {bulb.top.name}</b> ({bulb.top.value}) — {(bulb.top.probability * 100).toFixed(1)}% · {bulb.top.tilesNeeded} tile{bulb.top.tilesNeeded === 1 ? "" : "s"} needed</p>
                  {bulb.top.needs.length > 0 && (
                    <p className="muted">Still need: {bulb.top.needs.map((n) => `${n.missing}× ${n.key}${n.jokerEligible ? " (joker ok)" : ""}`).join(", ")}</p>
                  )}
                  <ol className="bulb-list">
                    {bulb.ranked.slice(1, 4).filter((e) => e.possible).map((e) => (
                      <li key={e.handId}>{e.name} — {(e.probability * 100).toFixed(1)}% · needs {e.tilesNeeded}</li>
                    ))}
                  </ol>
                  <p className="muted">Highlighted rack tiles serve the top pick; dimmed ones are discard candidates.</p>
                </>
              ) : <p>No hand on the card is reachable from here — consider playing defensively.</p>}
            </section>
          )}

          {/* human rack + actions */}
          <section className={`panel me ${st.currentSeat === HUMAN && st.phase !== "finished" ? "active" : ""}`} aria-label="Your rack">
            <div className="row spread">
              <span className="opp-name">{SEAT_NAMES[HUMAN]}{st.deadSeats.includes(HUMAN) ? " — DEAD" : ""}{snap.autopilot ? " · autopilot" : ""}</span>
              {rules.lightbulbEnabled && (
                <button className={`btn ${bulbOpen ? "primary" : ""}`} disabled={!myTurn} onClick={() => setBulbOpen(!bulbOpen)}>💡 Lightbulb</button>
              )}
            </div>
            <div className="row tight">
              {st.exposures[HUMAN]!.map((e, i) => (
                <span key={i} className="exposure">{e.tiles.map((t, j) => <TileFace key={j} tile={t} width={30} />)}</span>
              ))}
            </div>
            <div className="row wrap rackrow">
              {rack.map((t, i) => (
                <span key={i} style={{ opacity: bulb && bulb.top && !keepSet.has(tileKey(t)) && t.kind !== "joker" ? 0.45 : 1 }}>
                  <TileFace tile={t} width={44} selected={selected.includes(i)}
                    onClick={myTurn ? () => { setSelected(selected.includes(i) ? [] : [i]); setConfirmArmed(false); setExchangeMode(false); } : undefined} />
                </span>
              ))}
            </div>
            {myTurn && (
              <div className="row wrap">
                <button className={`btn ${confirmArmed ? "danger" : "primary"}`} disabled={!selTile} onClick={doDiscard}>
                  {confirmArmed ? `Confirm discard ${selTile ? tileLabel(selTile) : ""}` : "Discard"}
                </button>
                {winningHands.length > 0 && (
                  <button className="btn mahj" onClick={() => { const r = c.humanDeclareMahj(winningHands[0]!); if (!r.ok) setToast(r.error ?? ""); refresh(); }}>
                    Declare MAHJ
                  </button>
                )}
                {exchangeTargets.length > 0 && !exchangeMode && (
                  <button className="btn" onClick={() => setExchangeMode(true)}>Exchange joker…</button>
                )}
                {exchangeMode && exchangeTargets.map((x, i) => (
                  <button key={i} className="btn" onClick={() => {
                    const r = c.humanExchangeJoker(selTile!, x.seat, x.index);
                    if (!r.ok) setToast(r.error ?? ""); else setToast("Joker acquired");
                    setExchangeMode(false); setSelected([]); refresh();
                  }}>Take joker from {x.label}</button>
                ))}
              </div>
            )}
          </section>

          <section className="panel log" aria-label="Game log">
            {st.events.slice(-6).map((e, i) => <div key={i} className="muted">{e}</div>)}
          </section>
        </main>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}

      {dialog === "settings" && (
        <SettingsDialog rules={rules} onClose={() => setDialog(null)}
          onSave={(r) => { setRules(r); ls.set("mahj-rules", JSON.stringify(r)); c.setRules(r); refresh(); }} />
      )}
      {dialog === "cards" && (
        <CardManager activeCard={card} onClose={() => setDialog(null)}
          onUse={(newCard, json) => { setCard(newCard); ls.set("mahj-card", json); setToast(`Card ${newCard.edition} active for the next game`); }} />
      )}
      {dialog === "tutorial" && (
        <Tutorial onClose={() => { setDialog(null); ls.set("mahj-tutorial-seen", "1"); }} />
      )}
    </div>
  );
}
