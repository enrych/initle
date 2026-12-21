import { isLastStage, stagePoints, type View } from "@initle/core/client";
import { useOnStage } from "../../../shared/ui/screenSize";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Board } from "../../../shared/game/Board";
import { GuessForm } from "../../../shared/game/GuessForm";
import { ClueChip } from "../../../shared/game/ClueChip";
import { formatClock, formatRaceLength } from "../../../shared/time/duration";
import { Avatar, nameOrYou } from "../Players";
import { StagePips } from "../../../shared/game/StagePips";
import { Button, Card, ROUND_META } from "../../../shared/ui/ui";
import { useCountdown } from "../../../shared/time/clock";
import { cn } from "../../../shared/ui/cn";
import { confetti } from "../../../shared/effects/confetti";
import { useGameEvent, useRoom } from "../room";
import { sfx } from "../../../shared/effects/sound";
import { BIG_WIN_CONFETTI } from "./celebration";
import { PlayAgain } from "./PlayAgain";

/** A race is played on Crack it boards. */
const RACE_ROUND = "crack";
/** The race clock turns red for the last seconds. */
const RACE_LOW_TIME_MS = 10_000;
const ANSWER_FLASH_MS = 1600;

/** Time left in the race: counts to `race.endsAt` (the room's deadline adds a grace period), frozen while paused. */
export function RaceClock({ view, offset }: { view: View; offset: number }) {
  const onStage = useOnStage();
  const race = view.race!;
  const ticking = useCountdown(view.paused ? null : race.endsAt, offset);
  const left = view.paused ? Math.max(0, race.endsAt - view.paused.since) : ticking;
  return (
    <span
      role="timer"
      aria-label="Time left"
      className={cn(
        "rounded-xl border-[3px] border-outline font-display tabular-nums",
        onStage ? "px-6 py-1 text-6xl" : "px-3 text-2xl",
        left < RACE_LOW_TIME_MS ? "bg-bad text-white" : "bg-surface-2",
      )}
    >
      {formatClock(Math.min(view.settings.raceMs, left))}
    </span>
  );
}

type Score = NonNullable<View["race"]>["scores"][number];

/** Everyone's solved count, leader first. */
function ScoreChips({ view }: { view: View }) {
  const byId = new Map(view.players.map((p) => [p.id, p]));
  return (
    <ul className="flex flex-wrap justify-center gap-1.5" aria-label="Scores">
      {view.race!.scores.map((s) => {
        const p = byId.get(s.id);
        if (!p) return null;
        return (
          <li key={s.id} className={cn("flex items-center gap-1 rounded-lg border-2 border-outline px-2 font-display tabular-nums", s.id === view.me ? "bg-set text-outline" : "bg-surface-2")} title={`${p.name}: ${s.solved} solved`}>
            <span aria-hidden>{p.avatar}</span>
            <span className="max-w-20 truncate">{nameOrYou(p, view.me)}</span> {s.solved}
          </li>
        );
      })}
    </ul>
  );
}

type RaceFlash = { key: number; answer: string; solved: boolean; points: number };
type RaceTurn = { guess?: string; reveal?: boolean; skip?: boolean };

export function RaceScreen() {
  const { view, send } = useRoom();
  const race = view.race!;
  const p = race.puzzle;
  const [text, setText] = useState("");
  const [shake, setShake] = useState(0);
  const flash = useLastAnswerFlash(view, () => setText(""));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [p?.index]);

  useGameEvent((e) => {
    if (e.type !== "guess-result" || e.solved) return;
    if (e.newlyLocked > 0) sfx.lock();
    else {
      sfx.miss();
      setShake((s) => s + 1);
    }
    setText("");
  });

  if (race.sittingOut) return <SittingOut view={view} />;

  const turn = (body: RaceTurn) => p && send({ type: "race", index: p.index, ...body });
  return (
    <div className="flex flex-1 flex-col gap-4">
      {p && (
        <>
          <RacePuzzleCard puzzle={p} />
          <GuessForm text={text} onTextChange={setText} onSend={() => text.trim() && turn({ guess: text.trim() })} placeholder="Your guess" tone={RACE_ROUND} shake={shake} inputRef={inputRef} />
          <RaceTurnButtons stage={p.stage} onTurn={turn} />
          <p className="text-center text-xs text-muted">A wrong guess gives you a hint too. Solve as many as you can.</p>
        </>
      )}
      <div className="mt-auto">
        <ScoreChips view={view} />
      </div>
      <AnswerFlash flash={flash} />
    </div>
  );
}

/**
 * A new puzzle index means the last one ended (solved, skipped or out of hints): its answer shows for
 * ANSWER_FLASH_MS. `onNextPuzzle` runs as the index moves on.
 */
function useLastAnswerFlash(view: View, onNextPuzzle: () => void): RaceFlash | null {
  const race = view.race!;
  const index = race.puzzle?.index;
  const [flash, setFlash] = useState<RaceFlash | null>(null);
  const prevIndex = useRef(index ?? 0);
  useEffect(() => {
    if (index === undefined || index === prevIndex.current) return;
    prevIndex.current = index;
    onNextPuzzle();
    if (!race.last) return;
    const shown = { key: index, ...race.last };
    setFlash(shown);
    const timer = setTimeout(() => setFlash((cur) => (cur?.key === shown.key ? null : cur)), ANSWER_FLASH_MS);
    if (shown.solved) {
      sfx.solve();
      confetti({ count: 60 });
    } else sfx.miss();
    return () => clearTimeout(timer);
  }, [index]);
  return flash;
}

/** Joined mid-race: watch the scores, play the next one. */
function SittingOut({ view }: { view: View }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
      <div className="text-6xl" aria-hidden>
        🏁
      </div>
      <h1 className="text-4xl text-shadow-hard">Race in progress</h1>
      <p className="max-w-xs font-bold text-muted">You joined mid-race. Watch the scores: you'll play the next one.</p>
      <ScoreChips view={view} />
    </div>
  );
}

type RacePuzzle = NonNullable<NonNullable<View["race"]>["puzzle"]>;

function RacePuzzleCard({ puzzle }: { puzzle: RacePuzzle }) {
  return (
    <Card className="flex flex-col items-center gap-4 py-6">
      <StagePips stage={puzzle.stage} color={ROUND_META[RACE_ROUND].color} />
      <Board tiles={puzzle.board} type={RACE_ROUND} />
      {puzzle.hint && <ClueChip hint={puzzle.hint} />}
      <p className="text-xs font-bold text-muted">
        #{puzzle.index + 1} · {puzzle.wordCount} words · {puzzle.pack} · worth {stagePoints(puzzle.stage)}
      </p>
    </Card>
  );
}

function RaceTurnButtons({ stage, onTurn }: { stage: number; onTurn: (body: RaceTurn) => void }) {
  return (
    <div className="flex items-center justify-center gap-5">
      <button onClick={() => onTurn({ reveal: true })} disabled={isLastStage(stage)} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline disabled:opacity-40">
        Get a hint
      </button>
      <button onClick={() => onTurn({ skip: true })} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
        Skip ▸
      </button>
    </div>
  );
}

/** The last puzzle's answer, over the screen for a moment. */
function AnswerFlash({ flash }: { flash: RaceFlash | null }) {
  return (
    <AnimatePresence>
      {flash && (
        <motion.div
          key={flash.key}
          className="pointer-events-none fixed inset-x-0 top-[calc(5rem+env(safe-area-inset-top))] z-50 flex justify-center px-4"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          role="status"
        >
          <div className={cn("panel-sm px-4 py-2 text-center", flash.solved ? "bg-good text-outline" : "bg-surface-2")}>
            <div className="font-display text-2xl">{flash.solved ? `Cracked! +${flash.points}` : "Skipped"}</div>
            <div className="text-sm font-bold" data-answer>
              {flash.answer}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Ranked list: rank, avatar, name, solved, points. */
export function RaceStandings({ view }: { view: View }) {
  const onStage = useOnStage();
  const byId = new Map(view.players.map((p) => [p.id, p]));
  return (
    <ol className={cn("space-y-2", onStage && "space-y-3")} aria-label="Race results">
      {view.race!.scores.map((s: Score, i) => {
        const p = byId.get(s.id);
        if (!p) return null;
        return (
          <motion.li
            key={s.id}
            layout
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: onStage ? 0 : i * 0.08 }}
            className={cn("panel-sm flex items-center gap-3 px-3 py-2", s.rank === 1 && "bg-set text-outline", s.id === view.me && s.rank !== 1 && "bg-surface-2", onStage && "gap-5 px-6 py-4")}
          >
            <span className={cn("w-7 text-center font-display text-2xl", onStage && "w-12 text-5xl")}>{s.rank}</span>
            <Avatar player={p} size={onStage ? "lg" : "md"} />
            <span className={cn("min-w-0 flex-1 truncate font-extrabold", onStage && "text-4xl")}>{nameOrYou(p, view.me)}</span>
            <span className="text-right leading-tight">
              <span className={cn("block font-display text-2xl tabular-nums", onStage && "text-5xl")}>{s.solved}</span>
              <span className={cn("block text-xs font-bold opacity-70", onStage && "text-xl")}>solved · {s.points} pts</span>
            </span>
          </motion.li>
        );
      })}
    </ol>
  );
}

export function RaceResults() {
  const { view } = useRoom();
  const me = view.race!.scores.find((s) => s.id === view.me);
  const won = me?.rank === 1;
  useEffect(() => {
    sfx.fanfare();
    if (won) {
      const t = setTimeout(() => confetti(BIG_WIN_CONFETTI), 600);
      return () => clearTimeout(t);
    }
  }, []);

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="text-center">
        <h1 className="text-5xl text-shadow-hard">Time's up!</h1>
        <p className="mt-1 font-bold text-muted">
          {me ? `You solved ${me.solved} · #${me.rank}${won ? ". You win!" : ""}` : "You sat this race out."} · {formatRaceLength(view.settings.raceMs)}
        </p>
      </div>
      <RaceStandings view={view} />
      <div className="mt-auto space-y-2">
        <PlayAgain />
        <Link to="/" className="block">
          <Button variant="ghost" className="w-full">
            Home
          </Button>
        </Link>
      </div>
    </div>
  );
}

/** The race's intro card (no round to announce). */
export function RaceIntro({ view }: { view: View }) {
  const onStage = useOnStage();
  useEffect(() => sfx.reveal(), []);
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center text-center", onStage ? "gap-10" : "gap-6")}>
      <motion.div initial={{ scale: 0, rotate: 30 }} animate={{ scale: 1, rotate: -8 }} transition={{ type: "spring", stiffness: 300, damping: 12 }} className={onStage ? "text-9xl" : "text-7xl"} aria-hidden>
        🏁
      </motion.div>
      <motion.h1
        initial={{ scale: 2.6, rotate: -16, opacity: 0 }}
        animate={{ scale: 1, rotate: -4, opacity: 1 }}
        transition={{ type: "spring", stiffness: 480, damping: 16, delay: 0.1 }}
        className={cn("rounded-3xl border-4 border-outline bg-crack text-white shadow-[0_8px_0_var(--color-outline)]", onStage ? "px-12 py-5 text-[8rem]" : "px-7 py-3 text-6xl")}
      >
        Race!
      </motion.h1>
      <motion.p initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.3 }} className={cn("max-w-md font-bold", onStage ? "text-4xl" : "max-w-xs text-lg")}>
        Same puzzles for everyone, {formatRaceLength(view.settings.raceMs)} on the clock. Most solved wins.
      </motion.p>
    </div>
  );
}
