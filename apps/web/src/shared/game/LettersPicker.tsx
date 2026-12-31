import { type LettersRange, lettersIn } from "@initle/core/client";
import { Segmented } from "../ui/ui";

/** The fewest and most letters a game's initials may have, from those `offered`. The fewest is never more than the most. */
export function LettersPicker({ letters, offered, onChange, disabled }: { letters: LettersRange; offered: LettersRange; onChange: (letters: LettersRange) => void; disabled?: boolean }) {
  const options = lettersIn(offered);
  return (
    <div className="space-y-2">
      <p className="text-sm font-bold text-muted">Fewest</p>
      <Segmented label="Fewest letters" value={letters.min} options={options} onChange={(min) => onChange({ min, max: Math.max(min, letters.max) })} disabled={disabled} />
      <p className="text-sm font-bold text-muted">Most</p>
      <Segmented label="Most letters" value={letters.max} options={options} onChange={(max) => onChange({ min: Math.min(letters.min, max), max })} disabled={disabled} />
    </div>
  );
}
