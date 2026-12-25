import { resetText, streakAtRiskText, type DailyPuzzle, type DailyRecord, type DailyStats, type FriendRow } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Board } from "../../shared/game/Board";
import { GuessForm } from "../../shared/game/GuessForm";
import { ClueChip } from "../../shared/game/ClueChip";
import { formatCountdown } from "../../shared/time/duration";
import { errorMessage } from "../../shared/ui/errorMessage";
import { FriendsToday } from "../friends/Leaderboard";
import { plural } from "../../shared/ui/plural";
import { StagePips } from "../../shared/game/StagePips";
import { toast } from "../../shared/ui/Toasts";
import { About, Button, Card, Logo, NO_ROUND_ACCENT, Spinner } from "../../shared/ui/ui";
import { api } from "../../shared/api/api";
import { cn } from "../../shared/ui/cn";
import { dailyShareText, shareOrCopy } from "../../shared/share/share";
import { STREAK_MILESTONES, useDailyRecord, useStreakStatus } from "./streak";
import { msToLocalMidnight, useMidnight } from "../../shared/time/time";
import { sfx } from "../../shared/effects/sound";
import { confetti } from "../../shared/effects/confetti";
import { cachedMe, ensureProfile } from "../../shared/player/player";
import { friendUrl, social } from "../friends/social";
import { AccountButton, AccountSheet } from "../account/Account";
import { isSignedIn, useAccount } from "../account/auth";
import { applyGuessResult, loadDayState, saveDayState, type DayState } from "./dailyGame";

const STREAK_MEANING = "Streak: days in a row you played, solved or not.";
/** Big streak news waits for the solve's own confetti to settle. */
const MILESTONE_DELAY_MS = 900;

function useNextPuzzleCountdown(): string {
  return formatCountdown(useMidnight());
}

export function DailyPage() {
  const [params] = useSearchParams();
  const requested = Number(params.get("day")) || undefined;
  const [puzzle, setPuzzle] = useState<DailyPuzzle | null>(null);
  const [st, setSt] = useState<DayState | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const countdown = useNextPuzzleCountdown();
  const record = useDailyRecord();
  const streak = useStreakStatus();

  useEffect(() => {
    api
      .daily(requested)
      .then((p) => {
        setPuzzle(p);
        const start = loadDayState(p);
        setSt(start);
      })
      .catch((e) => setLoadError(errorMessage(e)));
  }, [requested]);

  useEffect(() => {
    if (st) saveDayState(st);
  }, [st]);

  const submit = async () => {
    if (!st || !puzzle || busy || !text.trim()) return;
    const sent = text.trim();
    setBusy(true);
    try {
      // Register this player first so the server counts the guess for leaderboards. Never blocks play.
      if (puzzle.day === puzzle.today) await ensureProfile().catch(() => null);
      const res = await api.dailyGuess({ day: st.day, guess: sent, progress: st.progress ?? null, made: st.stage });
      const counted = res.counted !== false;
      const attempt = { guess: sent, newlyLocked: res.newlyLocked };
      // The server's list once it keeps the game; this device's own for a guest (or a game begun before it did).
      const attempts = res.attempts && res.attempts.length >= st.attempts.length ? res.attempts : counted ? [...st.attempts, attempt] : st.attempts;
      // Clear only what was sent: anything typed while the guess was in flight stays for the next Enter.
      setText((t) => (t.trim() === sent ? "" : t));
      if (!counted) toast("You played on another device. Here's where your game stands.", "good", 3500);
      else if (res.solved) {
        sfx.solve();
        confetti();
      }
      else if (res.newlyLocked > 0) sfx.lock();
      else {
        sfx.miss();
        setShake((s) => s + 1);
      }
      setSt(applyGuessResult(st, res, attempts));
      if (res.done) {
        if (puzzle.day === puzzle.today) {
          // Streak news only for the guess that finished it here, with the streak the server counted.
          const streakNow = counted ? (res.record?.streak ?? 0) : 0;
          if (STREAK_MILESTONES.includes(streakNow)) {
            setTimeout(() => {
              confetti({ count: 200, spread: 1.4 });
              toast(`🔥 ${streakNow}-day streak! Keep it going tomorrow.`, "good", 4500);
            }, MILESTONE_DELAY_MS);
          } else if (streakNow > 1) toast(`🔥 ${streakNow}-day streak!`, "good", 3000);
        }
      } else inputRef.current?.focus();
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  if (loadError)
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p>{loadError}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </main>
    );
  if (!puzzle || !st)
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Spinner className="h-8 w-8" />
      </main>
    );


  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
      <DailyHeader puzzle={puzzle} />

      <Card className="flex flex-col items-center gap-4 py-7">
        {!st.done && <StagePips stage={st.stage} color={NO_ROUND_ACCENT} />}
        <Board tiles={st.board} type="crack" />
        {st.hint && <ClueChip hint={st.hint} />}
        <p className="text-xs text-muted">
          {puzzle.wordCount} words · {puzzle.pack}
        </p>
      </Card>

      {!st.done ? (
        <>
          {puzzle.day === puzzle.today && (
            <div className="text-center text-sm font-bold" data-testid="daily-clock">
              {streak.atRisk && <p className="text-ink">🔥 {streakAtRiskText(streak.streak)}</p>}
              <p className="text-muted">{resetText(msToLocalMidnight())}</p>
            </div>
          )}
          <GuessGuide stages={puzzle.stages} stage={st.stage} started={st.attempts.length > 0} />
          <GuessForm text={text} onTextChange={setText} onSend={() => void submit()} placeholder="Your guess" tone="crack" shake={shake} inputRef={inputRef} busy={busy} autoFocus />
        </>
      ) : (
        <DailyResult puzzle={puzzle} st={st} record={record} countdown={countdown} />
      )}

      <DailyAttempts state={st} />

      <footer className="mt-auto flex justify-center gap-4 pt-4 text-sm text-muted">
        {puzzle.day > 1 && (
          <Link to={`/daily?day=${puzzle.day - 1}`} className="hover:text-ink">
            ← Previous day
          </Link>
        )}
        {puzzle.day < puzzle.today && (
          <Link to="/daily" className="hover:text-ink">
            Today →
          </Link>
        )}
        <Link to="/" className="hover:text-ink">
          Play with friends
        </Link>
      </footer>
    </main>
  );
}

function DailyResult({ puzzle, st, record, countdown }: { puzzle: DailyPuzzle; st: DayState; record: DailyRecord; countdown: string }) {
  const solvedStage = st.solved ? st.stage : null;
  const isToday = puzzle.day === puzzle.today;
  const [friends, setFriends] = useState<FriendRow[] | null>(null);
  useEffect(() => {
    if (!isToday) return;
    ensureProfile()
      .then(() => social.friends(puzzle.day))
      .then((f) => setFriends(f.players))
      .catch(() => setFriends(null));
  }, [isToday, puzzle.day]);
  const me = cachedMe();
  const grid = dailyShareText(puzzle.day, solvedStage, puzzle.stages, record.lastDay === puzzle.day ? record.streak : 0);
  const share = async () => {
    const res = await shareOrCopy(
      me && isToday ? { text: `${grid}\nCan you beat me?`, url: friendUrl(me.id) } : { text: grid, url: `${location.origin}/daily` },
    );
    if (res === "copied") toast("Result copied", "good");
  };
  const hasFriends = (friends?.length ?? 0) > 1;
  const account = useAccount();
  const [saveOpen, setSaveOpen] = useState(false);
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
      <div className="text-center">
        <p className={cn("text-4xl text-shadow-hard", st.solved ? "text-good" : "text-bad")}>{st.solved ? `Solved in ${st.stage + 1}!` : "So close."}</p>
        <p className="mt-1 text-lg">
          The answer: <b>{st.answer}</b>
        </p>
        <About text={st.about} className="mt-2" />
      </div>
      <pre className="panel p-4 text-center font-sans text-xl">{grid}</pre>
      <Button size="lg" variant="crack" className="w-full" onClick={share}>
        Share result
      </Button>

      {puzzle.day === puzzle.today && (
        <div className="space-y-1">
          <RecordTiles record={record} />
          <p className="text-center text-xs text-muted">{STREAK_MEANING}</p>
        </div>
      )}

      {isToday && account && !isSignedIn(account) && account.available.length > 0 && (
        <button type="button" onClick={() => setSaveOpen(true)} className="panel-sm flex w-full items-center justify-between gap-3 bg-surface-2 px-4 py-3 text-left transition hover:-translate-y-0.5">
          <span>
            <span className="block font-display text-lg">💾 Save your streak</span>
            <span className="block text-sm font-bold text-muted">Sign in so your scores and streak follow you to any device.</span>
          </span>
          <span className="text-2xl" aria-hidden>
            →
          </span>
        </button>
      )}
      <AccountSheet open={saveOpen} onClose={() => setSaveOpen(false)} screen={{ dailyDate: puzzle.date }} />

      {isToday && friends && (
        <Card className="space-y-3">
          <div className="flex items-baseline justify-between">
            <p className="font-display text-xl">{hasFriends ? "Friends today" : "Play against friends"}</p>
            <Link to="/friends" className="text-sm font-bold text-muted underline-offset-4 hover:text-ink hover:underline">
              Leaderboards →
            </Link>
          </div>
          {hasFriends ? (
            <FriendsToday rows={friends} limit={6} />
          ) : (
            <p className="text-sm text-muted">Share your result: anyone who opens your link becomes your friend, and you'll see each other's scores and streaks here.</p>
          )}
        </Card>
      )}

      {st.stats && <Distribution stats={st.stats} solvedStage={solvedStage} />}

      {puzzle.day === puzzle.today && <p className="text-center text-sm text-muted">Next puzzle in {countdown}</p>}
    </motion.div>
  );
}

function DailyHeader({ puzzle }: { puzzle: DailyPuzzle }) {
  const streak = useStreakStatus();
  return (
    <header className="flex items-center justify-between">
      <Link to="/" aria-label="Home">
        <Logo size="sm" />
      </Link>
      <div className="text-right text-sm text-muted">
        <div className="flex items-center justify-end gap-2">
          {streak.streak > 0 && (
            <span className="rounded-lg border-2 border-outline bg-set px-1.5 font-display text-sm text-outline" title="Daily streak">
              🔥 {streak.streak}
            </span>
          )}
          <span className="whitespace-nowrap font-display text-2xl text-ink text-shadow-hard">Daily #{puzzle.day}</span>
        </div>
        {puzzle.date}
      </div>
      <AccountButton compact className="ml-2" screen={{ dailyDate: puzzle.date }} />
    </header>
  );
}

/** How the Daily works before the first guess; guesses left after it. */
function GuessGuide({ stages, stage, started }: { stages: number; stage: number; started: boolean }) {
  const triesLeft = stages - stage;
  if (started)
    return (
      <p className="text-center text-sm text-muted">
        {triesLeft} {plural(triesLeft, "guess", "guesses")} left. Each miss gives a hint. Correct words stay green.
      </p>
    );
  return (
    <div className="panel-sm space-y-1.5 p-4 text-sm">
      <p className="font-display text-lg">How it works</p>
      <p className="font-bold text-muted">Guess the phrase from its first letters. You have {stages} guesses.</p>
      <p className="font-bold text-muted">Each miss gives a hint: word lengths, then the clue, then letters. Words you get right stay green, so partial guesses help.</p>
    </div>
  );
}

function DailyAttempts({ state: st }: { state: DayState }) {
  if (st.attempts.length === 0) return null;
  return (
    <ol className="space-y-1.5" aria-label="Your guesses">
      {st.attempts.map((a, i) => (
        <li key={i} className="panel-sm flex items-center justify-between px-3 py-2 text-sm">
          <span className="truncate">
            <span className="mr-2 text-muted">{i + 1}.</span>
            {a.guess}
          </span>
          <span className={cn("shrink-0 font-semibold", a.newlyLocked > 0 ? "text-good" : "text-muted")}>
            {st.solved && i === st.attempts.length - 1 ? "solved" : a.newlyLocked > 0 ? `+${a.newlyLocked} words` : "no match"}
          </span>
        </li>
      ))}
    </ol>
  );
}

function RecordTiles({ record }: { record: DailyRecord }) {
  return (
    <div className="grid grid-cols-4 gap-2 text-center">
      {[
        ["Played", record.played],
        ["Win %", record.played ? Math.round((record.wins / record.played) * 100) : 0],
        ["Streak", record.streak],
        ["Best", record.best],
      ].map(([k, v]) => (
        <div key={k} className="panel-sm p-3">
          <div className="font-display text-2xl font-bold">{v}</div>
          <div className="text-xs text-muted">{k}</div>
        </div>
      ))}
    </div>
  );
}

/** How everyone did today: solves per hint stage, then misses. */
function Distribution({ stats, solvedStage }: { stats: DailyStats; solvedStage: number | null }) {
  const counts = [...stats.byStage, stats.failed];
  const total = counts.reduce((sum, n) => sum + n, 0);
  const max = Math.max(1, ...counts);
  if (total === 0) return null;
  return (
    <Card className="space-y-1.5">
      <p className="mb-2 text-sm text-muted">How {total} {plural(total, "player")} did today</p>
      {counts.map((n, i) => {
        const mine = i === (solvedStage ?? stats.byStage.length);
        return (
          <div key={i} className="flex items-center gap-2 text-sm">
            <span className="w-4 text-right text-muted">{i < stats.byStage.length ? i + 1 : "X"}</span>
            <div className="h-6 flex-1">
              <div className={cn("flex h-full min-w-6 items-center justify-end rounded-md px-2 text-xs font-bold", mine ? "border-2 border-outline bg-crack text-white" : "border-2 border-outline bg-surface-2")} style={{ width: `${(n / max) * 100}%` }}>
                {n}
              </div>
            </div>
          </div>
        );
      })}
    </Card>
  );
}
