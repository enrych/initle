// Browser entry: everything the web app needs, without zod schemas or the pack catalogue.
export * from "./config";
export * from "./types";
export * from "./text";
export { suggestName } from "./account";
export { buildBoard, revealedPositions } from "./view";
export { localDay, msToMidnight, resetText, streakAtRiskText, untilText } from "./clock";
export type { ClientMessage, ServerMessage, PackSummary } from "./protocol";
export { RACE, racePoints, raceRanking } from "./race";
export type { RaceScore } from "./race";
