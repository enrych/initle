import { SPEED_PRESETS, type Settings, type Speed } from "@initle/core/client";
import { formatSeconds } from "../../shared/time/duration";

export const MODES: Record<Settings["mode"], { emoji: string; label: string }> = {
  classic: { emoji: "🎉", label: "Classic" },
  race: { emoji: "🏁", label: "Race" },
};

const perHint = (stageMs: number) => `${formatSeconds(stageMs)} per hint`;

export const SPEEDS: { id: Exclude<Speed, "custom">; label: string; hint: string }[] = [
  { id: "relaxed", label: "Relaxed", hint: perHint(SPEED_PRESETS.relaxed.stageMs) },
  { id: "normal", label: "Normal", hint: perHint(SPEED_PRESETS.normal.stageMs) },
  { id: "fast", label: "Fast", hint: perHint(SPEED_PRESETS.fast.stageMs) },
  { id: "untimed", label: "No timer", hint: "Host moves on" },
];

/** The speed in one phrase: its name, or the custom hint interval. */
export function speedSummary(settings: Pick<Settings, "speed" | "timers">): string {
  if (settings.speed === "custom") return perHint(settings.timers.stageMs);
  return SPEEDS.find((s) => s.id === settings.speed)!.label;
}
