import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { sfx } from "../effects/sound";
import { Board } from "../game/Board";
import { spacedInitials } from "../game/initials";
import { cn } from "../ui/cn";
import { plural } from "../ui/plural";
import { TimerRing } from "../ui/TimerRing";
import { Button, Card, Spinner } from "../ui/ui";
import { type Correction, type PlayEntry, type PlayState, foundNames } from "./play-session";

type Props = {
  initials: string;
  /** When the game's time runs out, on the server's clock. */
  deadline: number;
  /** How far the server's clock is ahead of this device's. */
  clockOffset: number;
  /** The game's full length, in ms. */
  durationMs: number;
  play: PlayState;
  onType: (text: string) => void;
  onSubmit: () => void;
  /** What the header shows beside the clock: a room, every player's live count. Left out: the player's own count. */
  counts?: ReactNode;
};

const MARKS: Record<Exclude<PlayEntry["kind"], "found">, string> = { "not-counted": "not counted", "already-found": "already found" };

/**
 * A timed game while it is played: the initials, the clock, one input with the correction on offer above it, and
 * the player's entries below, newest first. The input comes right under the tiles, so a phone's keyboard never
 * covers it.
 */
export function PlayScreen({ initials, deadline, clockOffset, durationMs, play, onType, onSubmit, counts }: Props) {
  const found = foundNames(play.entries).length;
  useFoundSound(found);
  return (
    <div className="flex flex-1 flex-col gap-3">
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          {counts ?? (
            <span className="rounded-lg border-2 border-outline bg-surface-2 px-2 font-display tabular-nums" aria-live="polite">
              {found} {plural(found, "name")}
            </span>
          )}
          <TimerRing deadline={deadline} offset={clockOffset} total={durationMs} />
        </div>
        <Board initials={initials} />
      </Card>
      <CorrectionLine correction={play.correction} />
      <EntryForm initials={initials} play={play} onType={onType} onSubmit={onSubmit} />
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

/** "Robert Patinson → Robert Pattinson?", shown only after Enter. Its line is kept when empty, so the input never jumps. */
function CorrectionLine({ correction }: { correction: Correction | null }) {
  return (
    <p className="flex min-h-6 items-center justify-center text-center text-sm font-bold" aria-live="polite">
      {correction && (
        <motion.span key={correction.name} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
          <s className="text-muted">{correction.typed}</s> <span className="text-muted">→</span> <b className="text-set">{correction.name}?</b>{" "}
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
        aria-label={`A name that fits ${spacedInitials(initials)}`}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="send"
        autoFocus
        className="field h-14 w-full px-4 text-lg"
      />
      <Button type="submit" variant="crack" size="lg" disabled={play.isChecking || !hasEntryToSend} aria-label="Enter">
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
  const isFound = entry.kind === "found";
  return (
    <motion.li initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between gap-3 rounded-xl bg-bg-deep px-3 py-1.5 text-sm">
      <span className={cn("truncate font-bold", !isFound && "text-muted")}>{entry.kind === "not-counted" ? entry.text : entry.name}</span>
      {isFound ? (
        <span className="shrink-0 font-extrabold text-good" aria-hidden>
          ✓
        </span>
      ) : (
        <span className="shrink-0 text-xs font-bold text-muted">{MARKS[entry.kind]}</span>
      )}
    </motion.li>
  );
}
