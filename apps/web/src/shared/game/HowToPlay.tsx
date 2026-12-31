import { CONFIG, DAILY_LENGTH_MS, ROUND_COUNT, ROUND_LENGTHS_MS, SECOND_MS } from "@initle/core/client";
import { cn } from "../ui/cn";
import { Board } from "./Board";
import { spacedInitials } from "./initials";

const EXAMPLE = { initials: "BB", names: "Breaking Bad, Big Ben, Bugs Bunny…" };

/** One entry typed for a set of initials: whether it counts, and the rule that decides it. */
export type WorkedEntry = { text: string; counts: boolean; why: string };
export type WorkedExample = { initials: string; entries: WorkedEntry[] };

/** The examples How to play works through, one rule each. Every entry that counts fits its initials (tested). */
export const WORKED_EXAMPLES: WorkedExample[] = [
  {
    initials: "RP",
    entries: [
      { text: "Robert Pattinson", counts: true, why: "one specific person" },
      { text: "Red Panda", counts: false, why: "a kind of animal: you can say “a red panda”" },
    ],
  },
  { initials: "TDK", entries: [{ text: "The Dark Knight", counts: true, why: "every word counts, “The” too" }] },
  { initials: "SM", entries: [{ text: "Spider-Man", counts: true, why: "a hyphen fits both ways, so it fits S too" }] },
  { initials: "JKR", entries: [{ text: "J.K. Rowling", counts: true, why: "each dotted letter is a word" }] },
  { initials: "TAJ", entries: [{ text: "Tom & Jerry", counts: true, why: "& counts as “and”" }] },
  {
    initials: "RI",
    entries: [
      { text: "Rocky II", counts: true, why: "Roman numerals are letters" },
      { text: "Rocky 2", counts: false, why: "names with digits are left out" },
    ],
  },
];

const seconds = (ms: number) => ms / SECOND_MS;
const ROUND_SECONDS = new Intl.ListFormat("en", { type: "disjunction" }).format(ROUND_LENGTHS_MS.map((ms) => String(seconds(ms))));

export function HowToPlay() {
  return (
    <div className="space-y-5 text-left text-[15px] leading-relaxed">
      <p className="text-muted">
        Every game shows a set of <b className="text-ink">initials</b>. Name as many proper names as you can that fit them before the time runs out.
      </p>
      <div className="space-y-3 rounded-2xl bg-bg-deep p-4 text-center">
        <Board initials={EXAMPLE.initials} size="sm" />
        <p className="text-sm text-muted">{EXAMPLE.names}</p>
      </div>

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
              <span className="w-14 shrink-0 font-display text-base">{spacedInitials(example.initials)}</span>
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
          <b className="text-ink">Daily:</b> the same initials for everyone, one go of {seconds(DAILY_LENGTH_MS)} seconds. Each name scores 1. Playing keeps your streak, even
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
