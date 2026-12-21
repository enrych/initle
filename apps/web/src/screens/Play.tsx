import { CONFIG } from "@initle/core/client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Board } from "../components/Board";
import { GuessHistory } from "../components/GuessHistory";
import { PlayerStrip } from "../components/Players";
import { plural } from "../components/plural";
import { isLastStage, stagePoints, StagePips } from "../components/StagePips";
import { toast } from "../components/Toasts";
import { Button, ROUND_META, Stamp } from "../components/ui";
import { confetti } from "../lib/confetti";
import { useCountdown } from "../lib/clock";
import { cn } from "../lib/cn";
import { useGameEvent, useRoom } from "../lib/room";
import { sfx } from "../lib/sound";

/** How long the "+points" burst stays after its entrance. */
const BURST_HOLD_MS = 700;

export function PlayScreen() {
  const { view, send, offset } = useRoom();
  const r = view.round!;
  const meta = ROUND_META[r.type];
  const [text, setText] = useState("");
  const [shake, setShake] = useState(0);
  const [burst, setBurst] = useState<number | null>(null);
  // This round's guesses and what each earned, so a miss isn't silently forgotten.
  const [history, setHistory] = useState<{ round: number; text: string; result: string; good: boolean }[]>([]);
  const lastGuess = useRef("");
  const mine = history.filter((h) => h.round === r.index);
  const inputRef = useRef<HTMLInputElement>(null);
  const left = useCountdown(view.deadline, offset);
  const prevStage = useRef(r.stage);
  const solved = !!r.mySolve;
  const worthNow = stagePoints(r.stage) * r.multiplier;

  useEffect(() => {
    if (r.stage !== prevStage.current) sfx.stage();
    prevStage.current = r.stage;
  }, [r.stage]);

  useEffect(() => {
    if (!solved) inputRef.current?.focus();
  }, [solved, r.index]);

  useGameEvent((e) => {
    if (e.type === "guess-result") {
      const result = e.solved ? `solved! +${e.points}` : e.newlyLocked > 0 ? `+${e.newlyLocked} ${plural(e.newlyLocked, "word")}` : "no match";
      setHistory((h) => [...h, { round: r.index, text: lastGuess.current, result, good: e.solved || e.newlyLocked > 0 }].slice(-20));
      if (e.solved) {
        sfx.solve();
        confetti({ count: 90 });
        setBurst(e.points);
        setText("");
      } else if (e.newlyLocked > 0) {
        sfx.lock();
        toast(`+${e.newlyLocked} ${plural(e.newlyLocked, "word")} locked`, "good", 1500);
        setText("");
      } else {
        sfx.miss();
        setShake((s) => s + 1);
        setText("");
      }
    }
    if (e.type === "solve" && e.playerId !== view.me) {
      const p = view.players.find((x) => x.id === e.playerId);
      if (p) toast(`${p.avatar} ${p.name} cracked it${e.first ? " first!" : "!"}`, "info", 1600);
    }
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (mine.some((h) => h.text.toLowerCase() === t.toLowerCase())) {
      toast("You already tried that one", "info", 1500);
      return;
    }
    lastGuess.current = t;
    send({ type: "guess", text: t });
  };

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="space-y-2 text-center">
        <StagePips stage={r.stage} color={meta.color} />
        <p className="text-sm text-muted">
          {view.settings.speed === "untimed" ? (
            <>
              No timer · worth <b className="text-ink">{worthNow}</b> now · the host gives the next hint when you're ready
            </>
          ) : !isLastStage(r.stage) ? (
            <>
              Next hint in <b className="text-ink tabular-nums">{Math.ceil(left / 1000)}s</b> · worth <b className="text-ink">{worthNow}</b> now
            </>
          ) : (
            <>
              Last chance: <b className="text-ink tabular-nums">{Math.ceil(left / 1000)}s</b>
            </>
          )}
        </p>
        {view.settings.speed === "untimed" && view.hostId === view.me && (
          <Button variant="secondary" size="sm" onClick={() => send({ type: "next" })}>
            {isLastStage(r.stage) ? "Show the answer ▸" : "Get a hint ▸"}
          </Button>
        )}
      </div>

      <div className="flex min-h-40 flex-col items-center justify-center gap-4 panel px-3 py-6">
        <Board tiles={r.board} type={r.type} />
        <AnimatePresence>
          {r.hint && (
            <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-full border-[3px] border-outline bg-cream font-bold text-outline shadow-[0_3px_0_var(--color-outline)] px-4 py-1.5 text-center text-sm">
              <span className="opacity-60">Clue: </span>
              {r.hint}
            </motion.p>
          )}
        </AnimatePresence>
        <p className="text-xs text-muted">
          {r.wordCount} words · {r.pack}
        </p>
      </div>

      {solved ? (
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="panel bg-good p-5 text-center text-outline">
          <p className="font-display text-3xl">Cracked it! +{r.mySolve!.points}</p>
          <p className="mt-1 text-sm font-bold opacity-75">Solved at stage {r.mySolve!.stage + 1}. Watch the others sweat.</p>
        </motion.div>
      ) : (
        <form onSubmit={submit} className={cn("flex gap-2", shake && "animate-shake")} key={shake}>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, CONFIG.GUESS_MAX))}
            placeholder="Type a guess or any words you know"
            aria-label="Your guess"
            autoComplete="off"
            autoCorrect="on"
            enterKeyHint="send"
            className="field h-16 w-full px-4 text-lg"
          />
          <Button type="submit" variant={r.type} size="lg" disabled={!text.trim()} aria-label="Send guess">
            ↵
          </Button>
        </form>
      )}

      <GuessHistory guesses={mine} label="Your guesses this round" />

      <div className="mt-auto">
        <PlayerStrip players={view.players} me={view.me} wordCount={r.wordCount} />
      </div>

      <AnimatePresence>
        {burst !== null && (
          <motion.div
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onAnimationComplete={() => setTimeout(() => setBurst(null), BURST_HOLD_MS)}
          >
            <div className="flex flex-col items-center gap-3">
              <Stamp>CRACKED!</Stamp>
              <motion.span initial={{ scale: 0.3, y: 20 }} animate={{ scale: [0.3, 1.25, 1], y: 0 }} transition={{ delay: 0.15 }} className="font-display text-7xl text-good text-outline text-shadow-hard">
                +{burst}
              </motion.span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
