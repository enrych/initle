import { CONFIG, ROUND_COUNT, ROUND_LENGTHS_MS, SECOND_MS } from "@initle/core/client";
import { cn } from "../ui/cn";
import { Button } from "../ui/ui";
import { WORKED_EXAMPLES, type WorkedEntry } from "./example";
import { GameExample } from "./GameExample";
import { spacedInitials } from "./initials";

const seconds = (ms: number) => ms / SECOND_MS;
const ROUND_SECONDS = new Intl.ListFormat("en", { type: "disjunction" }).format(ROUND_LENGTHS_MS.map((ms) => String(seconds(ms))));

/** The full rules. `onWatchGuide`: opens the three-slide guide a player sees before their first game. */
export function HowToPlay({ onWatchGuide }: { onWatchGuide: () => void }) {
  return (
    <div className="space-y-5 text-left text-[15px] leading-relaxed">
      <Button variant="secondary" className="w-full" onClick={onWatchGuide}>
        ▶ Watch how it's played
      </Button>
      <p className="text-muted">
        Every game shows a set of <b className="text-ink">initials</b>. Name as many proper names as you can that fit them before the time runs out.
      </p>
      <GameExample className="rounded-2xl bg-bg-deep p-4" />

      <section className="space-y-2">
        <h3 className="font-display text-lg">What counts</h3>
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
          <li>
            <b>Proper names only:</b> one specific person, place or thing. Films, songs, books, shows, games, characters, places, brands and products, companies, teams,
            events.
          </li>
          <li>
            <b>Not kinds of things.</b> If you can say “a ___” or “my ___” about it (a dog, a chair, butter chicken), it doesn't count. Brands and products do: Apple, iPhone.
          </li>
          <li>
            <b>A one-word name that's also an everyday word</b> counts only if the thing is better known than the word, like Apple (the company) or Titanic. Dog
            doesn't: the animal is better known than the film.
          </li>
          <li>
            <b>Every word counts</b>, small ones too. Accents are plain letters (Pokémon is P), an acronym is one word (NASA is N), and symbols and punctuation are dropped
            (C++ is C, Ke$ha is K).
          </li>
          <li>
            <b>Other names count</b> for the same thing (SRK for Shah Rukh Khan), but each thing scores once.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h3 className="font-display text-lg">Examples</h3>
        <ul className="space-y-1.5 text-sm" aria-label="Examples">
          {WORKED_EXAMPLES.map((example) => (
            <li key={example.initials} className="flex gap-3 rounded-xl bg-bg-deep px-3 py-2">
              <span className="min-w-14 shrink-0 font-display text-base">{spacedInitials(example.initials)}</span>
              <span className="space-y-0.5">
                {example.entries.map((entry) => (
                  <WorkedEntryLine key={entry.text} entry={entry} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h3 className="font-display text-lg">Typing</h3>
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
          <li>Press Enter to send a name. Nothing is suggested while you type.</li>
          <li>Nearly right? A correction appears above the box: press Enter again to use it.</li>
          <li>No match: it's marked “not counted” and you keep going. Think it should count? Say so after the round.</li>
        </ul>
      </section>

      <section className="panel-sm space-y-1.5 p-4 text-sm text-muted">
        <p>
          <b className="text-ink">Daily:</b> the same initials for everyone, one timed go. Each name scores 1. Playing keeps your streak, even
          if you find none.
        </p>
        <p>
          <b className="text-ink">Solo:</b> random initials, and you pick {ROUND_SECONDS} seconds. 1 point a name; practice only, no streak.
        </p>
        <p>
          <b className="text-ink">In a room:</b> {CONFIG.MIN_PLAYERS} to {CONFIG.MAX_PLAYERS} players, {ROUND_COUNT.MIN} to {ROUND_COUNT.MAX} rounds of {ROUND_SECONDS}{" "}
          seconds. A name scores 1 point,
          plus 1 for every player in the round who missed it. Anyone who joins mid-game plays from the next game.
        </p>
      </section>
    </div>
  );
}

function WorkedEntryLine({ entry }: { entry: WorkedEntry }) {
  return (
    <span className="block">
      <b>{entry.text}</b> <span className={cn("font-bold", entry.counts ? "text-good" : "text-bad")}>{entry.counts ? "✓" : "✗"}</span>{" "}
      <span className="text-muted">{entry.why}</span>
    </span>
  );
}
