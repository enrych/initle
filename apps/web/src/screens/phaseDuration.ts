import { CONFIG, type View } from "@initle/core/client";

/** The full length of the current phase in ms, for timer rings; 0 for phases without a timer. */
export function phaseDurationMs(view: View): number {
  switch (view.phase) {
    case "intro":
      return CONFIG.INTRO_MS;
    case "play":
      return view.settings.timers.stageMs;
    case "write":
      return view.settings.timers.writeMs;
    case "vote":
      return view.settings.timers.voteMs;
    case "reveal":
      return view.round?.type === "fake" ? CONFIG.FAKE_REVEAL_MS : CONFIG.REVEAL_MS;
    case "scoreboard":
      return CONFIG.SCOREBOARD_MS;
    case "race":
      return view.settings.raceMs;
    default:
      return 0;
  }
}
