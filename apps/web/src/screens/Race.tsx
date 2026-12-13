import { CONFIG, type View } from "@initle/core/client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Board } from "../components/Board";
import { Avatar } from "../components/Players";
import { Button, Card } from "../components/ui";
import { useCountdown } from "../lib/clock";
import { cn } from "../lib/cn";
import { confetti } from "../lib/confetti";
import { useGameEvent, useRoom } from "../lib/room";
import { sfx } from "../lib/sound";
import { StagePips } from "./Play";

const RACE_COLOR = "#3f8cff";

/** "2 min" (or "8 s" for the test-only lengths). */
export const raceLength = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`);

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Time left in the race: counts to `race.endsAt` (the room's deadline adds a grace period), frozen while paused. */
export function RaceClock({ view, offset, big }: { view: View; offset: number; big?: boolean }) {
  const race = view.race!;
  const ticking = useCountdown(view.paused ? null : race.endsAt, offset);
  const left = view.paused ? Math.max(0, race.endsAt - view.paused.since) : ticking;
  return (
    <span
      role="timer"
      aria-label="Time left"
      className={cn(
        "rounded-xl border-[3px] border-outline font-display tabular-nums",
        big ? "px-6 py-1 text-6xl" : "px-3 text-2xl",
        left < 10_000 ? "bg-bad text-white" : "bg-surface-2",
      )}
    >
      {clock(Math.min(view.settings.raceMs, left))}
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
        const me = s.id === view.me;
        return (
          <li key={s.id} className={cn("flex items-center gap-1 rounded-lg border-2 border-outline px-2 font-display tabular-nums", me ? "bg-set text-outline" : "bg-surface-2")} title={`${p.name}: ${s.solved} solved`}>
            <span aria-hidden>{p.avatar}</span>
            <span className="max-w-20 truncate">{me ? "You" : p.name}</span> {s.solved}
          </li>
        );
      })}
    </ul>
  );
}

export function RaceScreen() {
  const { view, send } = useRoom();
  const race = view.race!;
  const p = race.puzzle;
  const [text, setText] = useState("");
  const [shake, setShake] = useState(0);
  const [flash, setFlash] = useState<{ key: number; answer: string; solved: boolean; points: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // A new puzzle index means the last one ended (solved, skipped or out of reveals): show its answer.
  const prevIndex = useRef(p?.index ?? 0);
  useEffect(() => {
    if (!p || p.index === prevIndex.current) return;
    prevIndex.current = p.index;
    setText("");
    if (!race.last) return;
    const f = { key: p.index, ...race.last };
    setFlash(f);
    const t = setTimeout(() => setFlash((cur) => (cur?.key === f.key ? null : cur)), 1600);
    if (f.solved) {
      sfx.solve();
      confetti({ count: 60 });
    } else sfx.miss();
    return () => clearTimeout(t);
  }, [p?.index]);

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

  const turn = (body: { guess?: string; reveal?: boolean; skip?: boolean }) => p && send({ type: "race", index: p.index, ...body });

  if (race.sittingOut)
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

  return (
    <div className="flex flex-1 flex-col gap-4">
      {p && (
        <>
          <Card className="flex flex-col items-center gap-4 py-6">
            <StagePips stage={p.stage} color={RACE_COLOR} />
            <Board tiles={p.board} type="daily" />
            {p.hint && <p className="rounded-full border-[3px] border-outline bg-cream px-4 py-1.5 text-sm font-bold text-outline shadow-[0_3px_0_var(--color-outline)]">Hint: {p.hint}</p>}
            <p className="text-xs font-bold text-muted">
              #{p.index + 1} · {p.wordCount} words · {p.pack} · worth {CONFIG.STAGE_POINTS[p.stage] ?? 100}
            </p>
          </Card>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) turn({ guess: text.trim() });
            }}
            className={cn("flex gap-2", shake && "animate-shake")}
            key={shake}
          >
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, CONFIG.GUESS_MAX))}
              placeholder="Your guess"
              aria-label="Your guess"
              autoComplete="off"
              enterKeyHint="send"
              className="field h-14 w-full px-4 text-lg"
            />
            <Button type="submit" variant="crack" size="lg" disabled={!text.trim()} aria-label="Send guess">
              ↵
            </Button>
          </form>
          <div className="flex items-center justify-center gap-5">
            <button onClick={() => turn({ reveal: true })} disabled={p.stage >= CONFIG.STAGES - 1} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline disabled:opacity-40">
              Reveal more letters
            </button>
            <button onClick={() => turn({ skip: true })} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
              Skip ▸
            </button>
          </div>
          <p className="text-center text-xs text-muted">A wrong guess reveals more letters too. Solve as many as you can.</p>
        </>
      )}
      {/* At the bottom, as in a party round: the answer flash covers the top. */}
      <div className="mt-auto">
        <ScoreChips view={view} />
      </div>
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
    </div>
  );
}

/** Ranked list: rank, avatar, name, solved, points. */
export function RaceStandings({ view, big }: { view: View; big?: boolean }) {
  const byId = new Map(view.players.map((p) => [p.id, p]));
  return (
    <ol className={cn("space-y-2", big && "space-y-3")} aria-label="Race results">
      {view.race!.scores.map((s: Score, i) => {
        const p = byId.get(s.id);
        if (!p) return null;
        return (
          <motion.li
            key={s.id}
            layout
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: big ? 0 : i * 0.08 }}
            className={cn("panel-sm flex items-center gap-3 px-3 py-2", s.rank === 1 && "bg-set text-outline", s.id === view.me && s.rank !== 1 && "bg-surface-2", big && "gap-5 px-6 py-4")}
          >
            <span className={cn("w-7 text-center font-display text-2xl", big && "w-12 text-5xl")}>{s.rank}</span>
            <Avatar player={p} size={big ? "lg" : "md"} />
            <span className={cn("min-w-0 flex-1 truncate font-extrabold", big && "text-4xl")}>{s.id === view.me ? "You" : p.name}</span>
            <span className="text-right leading-tight">
              <span className={cn("block font-display text-2xl tabular-nums", big && "text-5xl")}>{s.solved}</span>
              <span className={cn("block text-xs font-bold opacity-70", big && "text-xl")}>solved · {s.points} pts</span>
            </span>
          </motion.li>
        );
      })}
    </ol>
  );
}

export function RaceResults() {
  const { view, send } = useRoom();
  const isHost = view.hostId === view.me;
  const me = view.race!.scores.find((s) => s.id === view.me);
  const won = me?.rank === 1;
  useEffect(() => {
    sfx.fanfare();
    if (won) {
      const t = setTimeout(() => confetti({ count: 180, originY: 0.45, spread: 1.3 }), 600);
      return () => clearTimeout(t);
    }
  }, []);

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="text-center">
        <h1 className="text-5xl text-shadow-hard">Time's up!</h1>
        <p className="mt-1 font-bold text-muted">
          {me ? `You solved ${me.solved} · #${me.rank}${won ? ". You win!" : ""}` : "You sat this race out."} · {raceLength(view.settings.raceMs)}
        </p>
      </div>
      <RaceStandings view={view} />
      <div className="mt-auto space-y-2">
        {isHost ? (
          <Button size="lg" className="w-full" onClick={() => send({ type: "again" })}>
            Play again
          </Button>
        ) : (
          <p className="panel-sm p-3 text-center font-bold text-muted">Waiting for the host to start another game…</p>
        )}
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
export function RaceIntro({ view, big }: { view: View; big?: boolean }) {
  useEffect(() => sfx.reveal(), []);
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center text-center", big ? "gap-10" : "gap-6")}>
      <motion.div initial={{ scale: 0, rotate: 30 }} animate={{ scale: 1, rotate: -8 }} transition={{ type: "spring", stiffness: 300, damping: 12 }} className={big ? "text-9xl" : "text-7xl"} aria-hidden>
        🏁
      </motion.div>
      <motion.h1
        initial={{ scale: 2.6, rotate: -16, opacity: 0 }}
        animate={{ scale: 1, rotate: -4, opacity: 1 }}
        transition={{ type: "spring", stiffness: 480, damping: 16, delay: 0.1 }}
        className={cn("rounded-3xl border-4 border-outline bg-crack text-white shadow-[0_8px_0_var(--color-outline)]", big ? "px-12 py-5 text-[8rem]" : "px-7 py-3 text-6xl")}
      >
        Race!
      </motion.h1>
      <motion.p initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.3 }} className={cn("max-w-md font-bold", big ? "text-4xl" : "max-w-xs text-lg")}>
        Same puzzles for everyone, {raceLength(view.settings.raceMs)} on the clock. Most solved wins.
      </motion.p>
    </div>
  );
}
