import { phaseDurationMs, type View } from "@initle/core/client";
import { useCountdown } from "../../shared/time/time";
import { cn } from "../../shared/ui/cn";
import { NO_ROUND_ACCENT } from "../../shared/ui/ui";

/** The ring turns red for the last seconds. */
const LOW_SECONDS = 3;
/** Rings bigger than this (the stage screen) get a thicker stroke and bigger digits. */
const LARGE_RING_PX = 60;

/** `total` is the full phase/stage length in ms. */
export function TimerRing({ deadline, offset, total, color = NO_ROUND_ACCENT, size = 44, className }: { deadline: number | null; offset: number; total: number; color?: string; size?: number; className?: string }) {
  const left = useCountdown(deadline, offset);
  const frac = total > 0 ? Math.min(1, left / total) : 0;
  const r = size / 2 - 4;
  const circ = 2 * Math.PI * r;
  const secs = Math.ceil(left / 1000);
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }} role="timer" aria-label={`${secs} seconds left`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r + 1} fill="var(--color-bg-deep)" stroke="var(--color-outline)" strokeWidth="3" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={secs <= LOW_SECONDS ? "var(--color-bad)" : color}
          strokeWidth={size > LARGE_RING_PX ? 7 : 4.5}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - frac)}
          style={{ transition: "stroke-dashoffset 100ms linear" }}
        />
      </svg>
      <span className={cn("absolute inset-0 flex items-center justify-center font-display tabular-nums", size > LARGE_RING_PX ? "text-4xl" : "text-base", secs <= LOW_SECONDS && "text-bad")}>{deadline ? secs : ""}</span>
    </div>
  );
}

/** The full length of the view's current phase in ms, for timer rings; 0 for phases without a timer. */
export function viewPhaseDurationMs(view: View): number {
  const round = view.round && { type: view.round.type, skipped: view.reveal?.skipped ?? false };
  return phaseDurationMs(view.phase, view.settings, round);
}
