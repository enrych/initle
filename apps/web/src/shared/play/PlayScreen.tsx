import { ENTRY_MAX_LENGTH, type EntryResult } from "@initle/core/client";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { sfx } from "../effects/sound";
import { Board } from "../game/Board";
import { spacedInitials } from "../game/initials";
import { cn } from "../ui/cn";
import { Button, Card, Spinner } from "../ui/ui";
import { type Correction, type PlayEntry, type PlayState, type SentEntryAnswer, foundEntries } from "./play-session";

type Props = {
  initials: string;
  /** What the game shows above its tiles: a count and clock in Solo and the Daily (CountAndClock), each player's count in a room. */
  header: ReactNode;
  /** What the game shows under its input: the stuck hint (StuckHintLine). */
  hint: ReactNode;
  play: PlayState;
  onType: (text: string) => void;
  onSubmit: () => void;
};

/** What became of an entry, in the screen's words: an entry's mark, and what a screen reader is told of the latest. */
export const ANSWER_LABELS: Record<Exclude<EntryResult["result"], "corrected">, string> = {
  accepted: "found",
  already_found: "already found",
  not_counted: "not counted",
  too_late: "too late, the time is up",
};

/**
 * A timed game while it is played: the initials, the clock, one input with the correction on offer above it and the
 * stuck hint under it, and the player's entries below, newest first. The input comes right under the tiles, so a phone's keyboard never
 * covers it.
 */
export function PlayScreen({ initials, header, hint, play, onType, onSubmit }: Props) {
  useFoundSound(foundEntries(play.entries).length);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3">
      <Card className="space-y-3">
        {header}
        <Board initials={initials} />
      </Card>
      <AnswerAnnouncement latestAnswer={play.latestAnswer} />
      <CorrectionLine correction={play.correction} />
      <EntryForm initials={initials} play={play} onType={onType} onSubmit={onSubmit} />
      {hint}
      <EntryList entries={play.entries} />
    </div>
  );
}

function useFoundSound(found: number) {
  const previous = useRef(found);
  useEffect(() => {
    if (found > previous.current) sfx.lock();
    previous.current = found;
  }, [found]);
}

/** The entries' live region: a screen reader hears what became of each entry, as the others see it in the list or the correction line. */
function AnswerAnnouncement({ latestAnswer }: { latestAnswer: SentEntryAnswer | null }) {
  return (
    <p role="status" className="sr-only">
      {latestAnswer && describeAnswer(latestAnswer)}
    </p>
  );
}

function describeAnswer({ sent, answer }: SentEntryAnswer): string {
  if (answer.result === "corrected") return `${sent}: did you mean ${answer.name}? Enter to accept`;
  const shown = answer.result === "accepted" || answer.result === "already_found" ? answer.alias : sent;
  return `${shown}: ${ANSWER_LABELS[answer.result]}`;
}

/** "Robert Patinson → Robert Pattinson?", shown only after Enter. Its line is kept when empty, so the input never jumps. */
function CorrectionLine({ correction }: { correction: Correction | null }) {
  return (
    <p className="flex min-h-6 items-center justify-center text-center text-sm font-bold">
      {correction && (
        <motion.span key={correction.name} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
          <s className="text-muted">{correction.typed}</s> <span className="text-muted">→</span> <b className="text-primary">{correction.name}?</b>{" "}
          <span className="text-xs text-muted">Enter to accept</span>
        </motion.span>
      )}
    </p>
  );
}

function EntryForm({ initials, play, onType, onSubmit }: Pick<Props, "initials" | "play" | "onType" | "onSubmit">) {
  const input = useRef<HTMLInputElement>(null);
  const hasEntryToSend = play.correction !== null || play.text.trim() !== "";
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
        // A tap on the button took the focus: typing goes on without reaching for the input again.
        input.current?.focus();
      }}
    >
      <input
        ref={input}
        value={play.text}
        onChange={(e) => onType(e.target.value)}
        placeholder="Type a name"
        maxLength={ENTRY_MAX_LENGTH}
        aria-label={`A name that fits ${spacedInitials(initials)}`}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="send"
        autoFocus
        className="field h-14 w-full px-4 text-lg"
      />
      <Button type="submit" variant="play" size="lg" disabled={play.isChecking || !hasEntryToSend} aria-label="Enter">
        {play.isChecking ? <Spinner /> : "↵"}
      </Button>
    </form>
  );
}

function EntryList({ entries }: { entries: PlayEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <ol className="space-y-1" aria-label="Your entries">
      {entries.map((entry, position) => (
        // Counted from the oldest: a new entry goes on top, and the others keep their keys.
        <EntryRow key={entries.length - position} entry={entry} />
      ))}
    </ol>
  );
}

function EntryRow({ entry }: { entry: PlayEntry }) {
  return <EntryLine text={entry.result === "not_counted" ? entry.text : entry.alias} result={entry.result} />;
}

/**
 * An entry as the play screen lists it: the name found with ✓, or the text sent with what became of it. `mark`, when
 * given, is shown in place of that mark.
 */
export function EntryLine({ text, result, mark }: { text: string; result: PlayEntry["result"]; mark?: ReactNode }) {
  const isFound = result === "accepted";
  return (
    <motion.li initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between gap-3 rounded-xl bg-bg-deep px-3 py-1.5 text-sm">
      <span className={cn("truncate font-bold", !isFound && "text-muted")}>{text}</span>
      {mark ?? <ResultMark result={result} />}
    </motion.li>
  );
}

function ResultMark({ result }: { result: PlayEntry["result"] }) {
  if (result === "accepted") {
    return (
      <span className="shrink-0 font-extrabold text-good" aria-hidden>
        ✓
      </span>
    );
  }
  return <span className="shrink-0 text-xs font-bold text-muted">{ANSWER_LABELS[result]}</span>;
}
