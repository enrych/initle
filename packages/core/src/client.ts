// Browser entry: everything the web app needs, without zod schemas, server-only crypto (crypto.ts) or the puzzle rules.
export * from "./bytes";
export * from "./json";
export * from "./time";
export { pick, randomHex } from "./random";
export * from "./config";
export * from "./types";
export * from "./text";
export { suggestName } from "./account";
export { buildBoard } from "./view";
export * from "./api";
export { phaseDurationMs, type RoundTiming } from "./room-state/phases";
export { isMidGame, isRoundLive } from "./room-state/phases";
export { LAST_STAGE, isHintShown, isLastStage, revealedPositions, stagePoints } from "./stages";
export { DAILY_EPOCH, dayDate, localDay, msToMidnight, resetText, streakAtRiskText, untilText } from "./clock";
export type { ClientMessage, ServerMessage, PackSummary } from "./protocol";
export { RACE, raceRanking } from "./race/rules";
export type { RaceScore } from "./race/rules";
