import { CONFIG } from "@initle/core/client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Board } from "../components/Board";
import { ClueChip } from "../components/ClueChip";
import { errorMessage } from "../components/errorMessage";
import { GuessHistory } from "../components/GuessHistory";
import { PackPicker } from "../components/PackPicker";
import { plural } from "../components/plural";
import { isLastStage, StagePips } from "../components/StagePips";
import { usePacks } from "../components/usePacks";
import { AccountButton } from "../components/Account";
import { toast } from "../components/Toasts";
import { About, Button, Card, Logo, ROUND_META, Spinner, Stamp } from "../components/ui";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { confetti } from "../lib/confetti";
import { sfx } from "../lib/sound";
import { emptyRun, finishPuzzle, loadSoloState, newPuzzleState, pointsFor, saveSoloState, type SoloPuzzleState, type SoloState } from "./soloRun";

/** How long the "+points" burst stays on screen. */
const BURST_MS = 1300;

export function SoloPage() {
  const [st, setSt] = useState<SoloState>(loadSoloState);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [shake, setShake] = useState(0);
  const [burst, setBurst] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const packs = usePacks();
  // A reply arrives after an await: it applies to the state as it is then, not as it was when the call went out.
  const latest = useRef(st);
  latest.current = st;
  const isStillCurrent = (puzzleId: string) => latest.current.run !== null && latest.current.current?.id === puzzleId;

  useEffect(() => saveSoloState(st), [st]);
  useEffect(() => {
    if (st.current && !st.current.done) inputRef.current?.focus();
  }, [st.current?.id, st.current?.done]);

  const fetchNext = async (base: SoloState) => {
    setBusy(true);
    try {
      const p = await api.soloNext(base.packs);
      if (p.cycled) toast("You've seen every puzzle in these packs. Starting a fresh cycle!", "info", 4000);
      setSt({ ...base, current: newPuzzleState(p) });
      setText("");
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setBusy(false);
    }
  };

  const start = () => fetchNext({ ...st, run: emptyRun(), current: null });

  const endRun = () => {
    if (!st.run) return;
    const r = st.run;
    const best = { score: Math.max(st.best.score, r.score), streak: Math.max(st.best.streak, r.bestStreak), solved: Math.max(st.best.solved, r.solved) };
    const newBest = r.score > st.best.score && r.score > 0;
    setSt({ ...st, best, run: null, current: null });
    if (newBest) {
      confetti({ count: 180 });
      toast(`New best score: ${r.score}! (${r.solved} solved)`, "good", 4500);
    } else toast(`Run over: ${r.score} points, ${r.solved} solved`, "info", 3500);
  };

  const submitGuess = (e: React.FormEvent) => {
    e.preventDefault();
    void playTurn(text.trim(), false);
  };

  const askForHint = () => void playTurn("", true);

  /** Sends one turn: a typed guess, or (`reveal`) a request for the next hint. */
  const playTurn = async (t: string, reveal: boolean) => {
    const p = st.current;
    if (!p || p.done || (!t && !reveal) || busy) return;
    if (!reveal && p.attempts.some((a) => a.text.toLowerCase() === t.toLowerCase())) return toast("You already tried that one", "info", 1500);
    setBusy(true);
    try {
      const res = await api.soloGuess({ id: p.id, guess: t, progress: p.progress ?? null, reveal });
      const result = reveal ? "hint given" : res.solved ? "solved!" : res.newlyLocked > 0 ? `+${res.newlyLocked} ${plural(res.newlyLocked, "word")}` : "no match";
      const next: SoloPuzzleState = {
        ...p,
        board: res.board,
        stage: res.stage,
        locked: res.locked,
        hint: res.hint ?? p.hint,
        answer: res.answer ?? null,
        about: res.about ?? null,
        progress: res.progress ?? null,
        attempts: [...p.attempts, { text: reveal ? "(asked for a hint)" : t, result, good: res.solved || res.newlyLocked > 0 }],
      };
      if (!isStillCurrent(p.id)) return;
      // Clear only what was sent: anything typed while the guess was in flight stays for the next Enter.
      if (!reveal) setText((x) => (x.trim() === t ? "" : x));
      if (res.done) {
        const after = finishPuzzle(latest.current, next, res.solved);
        setSt(after);
        if (res.solved) {
          sfx.solve();
          confetti({ count: 90 });
          setBurst(after.current!.points);
          setTimeout(() => setBurst(null), BURST_MS);
        } else sfx.miss();
      } else {
        if (reveal) sfx.stage();
        else if (res.newlyLocked > 0) sfx.lock();
        else {
          sfx.miss();
          setShake((s) => s + 1);
        }
        setSt({ ...latest.current, current: next });
      }
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  const giveUp = async () => {
    const p = st.current;
    if (!p || p.done) return;
    setBusy(true);
    try {
      const res = await api.soloGiveUp(p.id, p.progress ?? null);
      if (!isStillCurrent(p.id)) return;
      setSt(finishPuzzle(latest.current, { ...p, board: res.board, hint: res.hint, answer: res.answer, about: res.about ?? null }, false));
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  const setPacks = (next: string[]) => {
    if (next.length === 0) return toast("Keep at least one pack", "bad");
    if (next.length > CONFIG.MAX_PACKS) return toast(`Up to ${CONFIG.MAX_PACKS} packs`, "bad");
    setSt({ ...st, packs: next });
  };

  if (!st.run) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
        <header className="flex items-center justify-between">
          <Link to="/" aria-label="Home">
            <Logo size="sm" />
          </Link>
          <div className="flex items-center gap-2">
            <span className="font-display text-2xl text-shadow-hard">Solo</span>
            <AccountButton compact />
          </div>
        </header>
        <div className="text-center">
          <h1 className="text-4xl text-shadow-hard">Endless solo</h1>
          <p className="mt-1 font-bold text-muted">Crack puzzle after puzzle, at your own pace. Solve sooner for more points; consecutive solves build a streak bonus.</p>
        </div>
        {(st.best.score > 0 || st.best.streak > 0) && (
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ["Best score", st.best.score],
              ["Best streak", st.best.streak],
              ["Most solved", st.best.solved],
            ].map(([k, v]) => (
              <div key={k} className="panel-sm p-3">
                <div className="font-display text-2xl">{v}</div>
                <div className="text-xs font-bold text-muted">{k}</div>
              </div>
            ))}
          </div>
        )}
        <Card>
          <h2 className="mb-2 font-display text-xl">Packs</h2>
          <PackPicker packs={packs} selected={st.packs} onChange={setPacks} />
        </Card>
        <Button size="lg" className="w-full" onClick={start} disabled={busy}>
          {busy ? <Spinner /> : "Start playing"}
        </Button>
        <p className="text-center text-sm font-bold text-muted">
          Want a challenge everyone shares?{" "}
          <Link to="/daily" className="text-ink underline">
            Play today's Daily
          </Link>
        </p>
      </main>
    );
  }

  const run = st.run;
  const p = st.current;
  const triesLeft = p ? CONFIG.STAGES - p.stage : 0;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-4 safe-bottom">
      <header className="flex items-center gap-2">
        <Link to="/" aria-label="Home">
          <Logo size="sm" still />
        </Link>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="rounded-lg border-2 border-outline bg-surface-2 px-2 font-display tabular-nums" title="Score">
            {run.score} pts
          </span>
          <span className={cn("rounded-lg border-2 border-outline px-2 font-display tabular-nums", run.streak > 0 ? "bg-set text-outline" : "bg-surface-2")} title="Streak">
            🔥 {run.streak}
          </span>
          <span className="rounded-lg border-2 border-outline bg-surface-2 px-2 font-display tabular-nums" title="Solved">
            ✓ {run.solved} solved
          </span>
        </div>
      </header>

      {!p ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="h-8 w-8" />
        </div>
      ) : (
        <>
          <Card className="flex flex-col items-center gap-4 py-6">
            {!p.done && <StagePips stage={p.stage} color={ROUND_META.crack.color} />}
            <Board tiles={p.board} type="crack" />
            {p.hint && <ClueChip hint={p.hint} />}
            <p className="text-xs font-bold text-muted">
              {p.wordCount} words · {p.pack}
            </p>
          </Card>

          {p.done ? (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-3 text-center">
              <p className={cn("text-3xl text-shadow-hard", p.solved ? "text-good" : "text-bad")}>{p.solved ? `Cracked it! +${p.points}` : "Missed this one"}</p>
              <p className="font-bold">
                The answer: <span className="font-extrabold">{p.answer}</span>
              </p>
              <About text={p.about} />
              {!p.solved && run.bestStreak > 1 && <p className="text-sm font-bold text-muted">Streak reset. Best this run: {run.bestStreak} in a row.</p>}
              <Button size="lg" className="w-full" onClick={async () => {
                  setBusy(true);
                  fetchNext(st);
                }} disabled={busy} autoFocus>
                {busy ? <Spinner /> : "Next puzzle ▸"}
              </Button>
            </motion.div>
          ) : (
            <>
              <p className="text-center text-sm font-bold text-muted">
                {triesLeft} {plural(triesLeft, "guess", "guesses")} left · worth {pointsFor(p.stage, run.streak)} now
              </p>
              <form onSubmit={submitGuess} className={cn("flex gap-2", shake && "animate-shake")} key={shake}>
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value.slice(0, CONFIG.GUESS_MAX))}
                  placeholder="Your guess, or any words you know"
                  aria-label="Your guess"
                  autoComplete="off"
                  enterKeyHint="send"
                  className="field h-14 w-full px-4 text-lg"
                />
                <Button type="submit" variant="crack" size="lg" disabled={busy || !text.trim()} aria-label="Send guess">
                  {busy ? <Spinner /> : "↵"}
                </Button>
              </form>
              <div className="flex items-center justify-center gap-5">
                <button onClick={askForHint} disabled={busy || isLastStage(p.stage)} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
                  {isLastStage(p.stage) ? "No hints left" : "Get a hint"}
                </button>
                <button onClick={giveUp} disabled={busy} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
                  Give up and show the answer
                </button>
              </div>
            </>
          )}

          <GuessHistory guesses={p.attempts} label="Your guesses" />
        </>
      )}

      <footer className="mt-auto flex justify-center gap-5 pt-4 text-sm font-extrabold text-muted">
        <button onClick={endRun} className="hover:text-ink">
          End run
        </button>
        <Link to="/" className="hover:text-ink">
          Play with friends
        </Link>
      </footer>

      <AnimatePresence>
        {burst !== null && (
          <motion.div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="flex flex-col items-center gap-3">
              <Stamp>CRACKED!</Stamp>
              <span className="font-display text-6xl text-good text-outline text-shadow-hard">+{burst}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
