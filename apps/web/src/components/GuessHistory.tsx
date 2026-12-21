import { cn } from "../lib/cn";

export type GuessLine = { text: string; result: string; good: boolean };

/** This puzzle's guesses, newest first, each with what it earned. */
export function GuessHistory({ guesses, label }: { guesses: GuessLine[]; label: string }) {
  if (guesses.length === 0) return null;
  return (
    <ol className="space-y-1" aria-label={label}>
      {guesses
        .slice()
        .reverse()
        .map((guess, i) => (
          <li key={i} className="flex items-center justify-between gap-3 rounded-xl bg-bg-deep px-3 py-1.5 text-sm">
            <span className="truncate font-bold">{guess.text}</span>
            <span className={cn("shrink-0 font-extrabold", guess.good ? "text-good" : "text-muted")}>{guess.result}</span>
          </li>
        ))}
    </ol>
  );
}
