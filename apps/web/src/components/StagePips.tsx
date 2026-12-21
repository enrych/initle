import { CONFIG } from "@initle/core/client";
import { cn } from "../lib/cn";

const STAGE_NAMES = ["Initials only", "Word lengths", "The clue", "Last letters", "Half the letters"];

/** Points for a solve at a hint stage, before any multiplier. */
export function stagePoints(stage: number): number {
  return CONFIG.STAGE_POINTS[stage] ?? 100;
}

export function isLastStage(stage: number): boolean {
  return stage >= CONFIG.STAGES - 1;
}

export function StagePips({ stage, color }: { stage: number; color: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5" aria-label={stage === 0 ? "No hints yet: initials only" : `Hint ${stage} of ${CONFIG.STAGES - 1}: ${STAGE_NAMES[stage] ?? ""}`}>
      {Array.from({ length: CONFIG.STAGES }, (_, i) => (
        <span key={i} className={cn("h-3.5 rounded-full border-2 border-outline transition-all", i === stage ? "w-10" : "w-3.5", i > stage && "bg-bg-deep")} style={i <= stage ? { background: color } : undefined} />
      ))}
    </div>
  );
}
