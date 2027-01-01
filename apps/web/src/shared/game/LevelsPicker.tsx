import { DIFFICULTY_LEVELS, type DifficultyLevel, orderedLevels } from "@initle/core/client";
import { segmentClass } from "../ui/ui";
import { LEVEL_LABELS } from "./levels";

/** The difficulty levels a game's initials are drawn from: any of them, at least one, so the last one picked stays. */
export function LevelsPicker({ levels, onChange, disabled }: { levels: readonly DifficultyLevel[]; onChange: (levels: DifficultyLevel[]) => void; disabled?: boolean }) {
  const toggle = (level: DifficultyLevel) => onChange(levels.includes(level) ? levels.filter((picked) => picked !== level) : orderedLevels([...levels, level]));
  return (
    <div role="group" aria-label="Levels" className="grid grid-cols-2 gap-2">
      {DIFFICULTY_LEVELS.map((level) => {
        const isPicked = levels.includes(level);
        const isLastPicked = isPicked && levels.length === 1;
        return (
          <button key={level} type="button" role="checkbox" aria-checked={isPicked} disabled={disabled || isLastPicked} onClick={() => toggle(level)} className={segmentClass(isPicked)}>
            {LEVEL_LABELS[level]}
          </button>
        );
      })}
    </div>
  );
}
