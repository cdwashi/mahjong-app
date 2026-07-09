/**
 * mahjong-engine — M1 public API.
 * Pure, deterministic, UI-free. The M2 app imports from here.
 */
export * from "./tiles";
export * from "./rng";
export * from "./wall";
export * from "./card/schema";
export * from "./engine/matcher";
export * from "./engine/scoring";

import practiceCardJson from "./card/practice-card.json";
import { loadCard, Card } from "./card/schema";

/** The bundled practice card (original fixture; not the NMJL card). */
export function getPracticeCard(): Card {
  return loadCard(practiceCardJson);
}
export * from "./gameplay/charleston";
export * from "./gameplay/turns";
export * from "./engine/lightbulb";
export * from "./ai/opponent";
export * from "./gameplay/settings";
