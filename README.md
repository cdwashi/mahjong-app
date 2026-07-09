# American Mah Jongg — Laura's Simulator & Strategy Assistant

152-tile American Mah Jongg, single player vs three AI opponents, with the
Lightbulb strategy assistant. Owner: **Laura**. Programmer: **Chuck**.
Milestones M1–M2 complete (v1 scope).

## Run it
```bash
npm install
npm run dev        # development — http://localhost:3000
```
Production: `npm run build` produces a static site in `out/` — host it on
any static file server (it is fully client-side; no backend needed).

## Verify (Chuck's standard)
```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest — 115 tests (107 engine + 8 controller)
npm run build       # next build (static export)
```

## What's inside
- `src/engine/` — the verified game engine (tiles, wall, Charleston, turn
  loop, matcher, scoring, Lightbulb, AI). Identical code to
  mahjong-engine-m2-phase3-1; tests run against it here.
- `src/game/controller.ts` — orchestration: Charleston flow, AI pacing,
  claim windows, save/resume, autopilot. Pure TS, fully tested.
- `src/ui/` — TileFace (Laura's approved art: mustard backs, open-mouthed
  dragons, soap bar, clown joker, bouquet), GameUI (board, rack, claim bar
  with countdown, Lightbulb panel, joker-exchange flow), dialogs (table
  rules, card manager, 8-step tutorial).
- `src/data/nmjl-card-2026.json` — Laura's verified 61-hand card (bundled).
  New editions: transcribe → export → import via the in-app Card manager.

## Features (Session F scope, all included)
Tutorial (auto-opens on first visit) · discard confirmation (two-tap) ·
joker-exchange flow (select natural → take joker buttons) · table-rule
toggles (blind pass, second Charleston, claim-window seconds, Lightbulb,
autopilot) · save/resume (autosave + export/import file) · AI takeover
("Autopilot") · responsive layout: PHONES, tablets 10"+, desktop.
