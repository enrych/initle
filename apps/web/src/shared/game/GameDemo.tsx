import { MotionConfig, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { ANSWER_LABELS, EntryLine } from "../play/PlayScreen";
import type { PlayEntry } from "../play/play-session";
import { Button } from "../ui/ui";
import { Board } from "./Board";
import { GAME_EXAMPLE, NAME_KINDS, type NameKind } from "./example";
import { spacedInitials } from "./initials";

/** The demo's pace: a letter typed, the pause before Enter, the pause before the next entry, the tiles' turn first. */
const TYPE_LETTER_MS = 55;
const ENTER_PAUSE_MS = 450;
const NEXT_ENTRY_PAUSE_MS = 700;
const TILES_TURN_MS = 900;
/** How often the demo moves on: a letter's time. */
const TICK_MS = TYPE_LETTER_MS;

/** An entry the demo types: a name that counts, marked with its kind, or the entry that doesn't, with why. */
type DemoEntry = { text: string; result: "accepted"; kind: NameKind } | { text: string; result: "not_counted"; why: string };

/** What the demo types, in order: the example's names, which count, then the entry that doesn't. */
export const DEMO_ENTRIES: DemoEntry[] = [
  ...GAME_EXAMPLE.names.map(({ text, kind }): DemoEntry => ({ text, result: "accepted", kind })),
  { text: GAME_EXAMPLE.notCounted.text, result: "not_counted", why: GAME_EXAMPLE.notCounted.why },
];

/** The demo at a moment: what is in the input, and how many of DEMO_ENTRIES are listed. */
export type DemoFrame = { typed: string; listed: number };

/** How long the demo plays: from then on it shows its last frame. */
export const DEMO_LENGTH_MS = DEMO_ENTRIES.reduce((total, entry) => total + entryMs(entry), TILES_TURN_MS);

/** The demo `elapsedMs` after it started: each entry typed a letter at a time, then sent with Enter and listed. */
export function demoFrameAt(elapsedMs: number): DemoFrame {
  let startsAt = TILES_TURN_MS;
  for (const [index, entry] of DEMO_ENTRIES.entries()) {
    const typingMs = entry.text.length * TYPE_LETTER_MS;
    if (elapsedMs < startsAt) return { typed: "", listed: index };
    if (elapsedMs < startsAt + typingMs) return { typed: entry.text.slice(0, Math.floor((elapsedMs - startsAt) / TYPE_LETTER_MS)), listed: index };
    if (elapsedMs < startsAt + typingMs + ENTER_PAUSE_MS) return { typed: entry.text, listed: index };
    startsAt += entryMs(entry);
  }
  return { typed: "", listed: DEMO_ENTRIES.length };
}

function entryMs(entry: DemoEntry): number {
  return entry.text.length * TYPE_LETTER_MS + ENTER_PAUSE_MS + NEXT_ENTRY_PAUSE_MS;
}

/**
 * The game played by itself on the example's initials, with the play screen's own tiles and entry lines: the names
 * type themselves in and count, then an entry that doesn't. With reduced motion, its last frame, still, the tiles
 * and lines not moving in either. A screen reader is told the whole example at once.
 */
export function GameDemo() {
  const isStill = useReducedMotion() ?? false;
  const elapsedMs = useElapsedMs(isStill ? 0 : DEMO_LENGTH_MS);
  const frame = demoFrameAt(isStill ? DEMO_LENGTH_MS : elapsedMs);
  const listed = DEMO_ENTRIES.slice(0, frame.listed).toReversed();
  return (
    <figure className="space-y-3">
      <figcaption className="sr-only">{describeDemo()}</figcaption>
      <MotionConfig reducedMotion="user">
        <div className="space-y-3" aria-hidden>
          <div className="panel-sm p-4">
            <Board initials={GAME_EXAMPLE.initials} />
          </div>
          <DemoInput typed={frame.typed} />
          <ol className="min-h-[6.75rem] space-y-1">
            {listed.map((entry) => (
              <EntryLine key={entry.text} text={entry.text} result={entry.result} mark={<DemoMark entry={entry} />} />
            ))}
          </ol>
        </div>
      </MotionConfig>
    </figure>
  );
}

function describeDemo(): string {
  const entries = DEMO_ENTRIES.map(describeEntry).join(". ");
  return `Example: the initials ${spacedInitials(GAME_EXAMPLE.initials)}. ${entries}.`;
}

function describeEntry(entry: DemoEntry): string {
  if (entry.result === "accepted") return `${entry.text} (${NAME_KINDS[entry.kind].label}): ${ANSWER_LABELS[entry.result]}`;
  return `${entry.text}: ${ANSWER_LABELS[entry.result]}, ${entry.why}`;
}

/** What the demo marks an entry with: a name's kind and ✓, or ✗ and why the entry doesn't count. */
function DemoMark({ entry }: { entry: DemoEntry }) {
  if (entry.result === "accepted") {
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <span>{NAME_KINDS[entry.kind].emoji}</span>
        <span className="font-extrabold text-good">✓</span>
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs font-bold text-muted">
      <span className="text-sm font-extrabold text-bad">✗</span>
      {entry.why}
    </span>
  );
}

/** The play screen's input and Enter as the demo types into them: nothing here takes a tap or the focus. */
function DemoInput({ typed }: { typed: string }) {
  return (
    <div className="flex gap-2">
      <div className="field flex h-14 w-full items-center px-4 text-lg">
        {typed ? (
          <>
            {typed}
            <span className="ml-0.5 h-6 w-0.5 animate-pulse bg-current" />
          </>
        ) : (
          <span className="text-muted">Type a name</span>
        )}
      </div>
      <Button variant="play" size="lg" tabIndex={-1} disabled={!typed}>
        ↵
      </Button>
    </div>
  );
}

/** Milliseconds since mount, moving on every TICK_MS until `untilMs`. */
function useElapsedMs(untilMs: number): number {
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    if (untilMs === 0) return;
    const startedAt = performance.now();
    const timer = setInterval(() => {
      const elapsed = performance.now() - startedAt;
      setElapsedMs(elapsed);
      if (elapsed >= untilMs) clearInterval(timer);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [untilMs]);
  return elapsedMs;
}
