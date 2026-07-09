"use client";
import React, { useRef, useState } from "react";
import type { TableRules } from "@/engine/gameplay/settings";
import { validateCard, loadCard, type Card } from "@/engine/card/schema";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function SettingsDialog({
  rules, onSave, onClose,
}: { rules: TableRules; onSave: (r: TableRules) => void; onClose: () => void }) {
  const [r, setR] = useState<TableRules>({ ...rules });
  const row = (label: string, key: keyof TableRules) => (
    <label className="setting-row">
      <span>{label}</span>
      <input type="checkbox" checked={Boolean(r[key])}
        onChange={(e) => setR({ ...r, [key]: e.target.checked })} />
    </label>
  );
  return (
    <Modal title="Table rules" onClose={onClose}>
      {row("Blind passes allowed in the Charleston", "blindPassAllowed")}
      {row("Offer the optional second Charleston", "secondCharlestonAllowed")}
      {row("Discard confirmation (tap twice to discard)", "discardConfirmation")}
      {row("Lightbulb available", "lightbulbEnabled")}
      {row("Allow AI takeover (autopilot)", "aiTakeoverAllowed")}
      <label className="setting-row">
        <span>Claim window (seconds)</span>
        <input type="number" min={2} max={30} value={r.claimWindowSeconds}
          onChange={(e) => setR({ ...r, claimWindowSeconds: Math.max(2, Math.min(30, Number(e.target.value) || 5)) })}
          style={{ width: 64 }} />
      </label>
      <p className="hint">Rule changes apply to the next game (except UI-only settings, which apply immediately).</p>
      <button className="btn primary" onClick={() => { onSave(r); onClose(); }}>Save rules</button>
    </Modal>
  );
}

export function CardManager({
  activeCard, onUse, onClose,
}: { activeCard: Card; onUse: (c: Card, json: string) => void; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const importFile = (f: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result));
        const issues = validateCard(raw);
        if (issues.length) {
          setErr(issues.slice(0, 5).map((i) => `${i.handId ?? "card"}: ${i.message}`).join(" · "));
          return;
        }
        const card = loadCard(raw);
        onUse(card, String(reader.result));
        onClose();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not read that file.");
      }
    };
    reader.readAsText(f);
  };
  return (
    <Modal title="Card manager" onClose={onClose}>
      <p>Active card: <b>{activeCard.edition}</b> — {activeCard.hands.length} hands.</p>
      <p className="hint">
        Import a new edition exported from the Card Transcriber. The card is
        validated before it can be used; a card with structural errors is
        refused with the reasons listed.
      </p>
      <button className="btn" onClick={() => fileRef.current?.click()}>Import card JSON</button>
      <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
      {err && <p className="error">{err}</p>}
      <p className="hint">Card changes take effect with the next new game.</p>
    </Modal>
  );
}

const TUTORIAL: Array<{ title: string; body: string }> = [
  { title: "Welcome, Laura", body: "American Mah Jongg is played with 152 tiles. Your goal: build one of the 14-tile hands printed on the card. This tutorial covers the flow of a game — you can reopen it anytime from the menu." },
  { title: "The deal", body: "Everyone gets 13 tiles; as East, you get 14 and will make the first discard. The remaining 99 tiles form the wall you all draw from." },
  { title: "The Charleston", body: "Before play, everyone passes 3 unwanted tiles: right, across, then left. On the last pass you may pass 'blind' (0–3 of your own, topping up unseen from what's coming to you). An optional second Charleston runs left, across, right, then a courtesy exchange with the player across. Jokers can never be passed." },
  { title: "Taking a turn", body: "On your turn you draw a tile, then discard one — tap a tile to select it, then tap Discard. With confirmation on, you'll tap Discard twice, so a slip never costs you a tile." },
  { title: "Claiming discards", body: "When an opponent discards, a claim window opens. You may claim the tile to complete an exposed pung, kong, quint, or sextet (placing the group face-up), or to declare Mahj. Claimed exposures mean you can no longer play concealed hands." },
  { title: "Jokers", body: "Jokers stand in for any tile in groups of 3 or more — never in pairs or singles. If an exposed group (yours or anyone's) contains a joker and you hold the matching natural tile, exchange it on your turn to take the joker." },
  { title: "The Lightbulb", body: "Tap the Lightbulb any time on your turn: it ranks every hand on the card by your real probability of completing it, shows what you still need, and marks which tiles to keep. It only ever uses information you can see." },
  { title: "Winning and scoring", body: "Declare Mahj when your 14 tiles (rack + exposures) match a card hand exactly. A hand with no jokers doubles its value. Win on a discard and the discarder pays double; draw the winning tile yourself and everyone pays double. A false Mahj makes your hand dead — the game plays on without you, so check the Lightbulb first!" },
];

export function Tutorial({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const step = TUTORIAL[i]!;
  return (
    <Modal title={`Tutorial ${i + 1} of ${TUTORIAL.length}: ${step.title}`} onClose={onClose}>
      <p style={{ lineHeight: 1.6 }}>{step.body}</p>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
        {i < TUTORIAL.length - 1
          ? <button className="btn primary" onClick={() => setI(i + 1)}>Next</button>
          : <button className="btn primary" onClick={onClose}>Play</button>}
      </div>
    </Modal>
  );
}
