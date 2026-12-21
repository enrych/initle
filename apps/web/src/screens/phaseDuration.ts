import { phaseDurationMs, type View } from "@initle/core/client";

/** The full length of the view's current phase in ms, for timer rings; 0 for phases without a timer. */
export function viewPhaseDurationMs(view: View): number {
  const round = view.round && { type: view.round.type, skipped: view.reveal?.skipped ?? false };
  return phaseDurationMs(view.phase, view.settings, round);
}
