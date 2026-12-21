import { CONFIG, resetText, streakAtRiskText } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Board } from "../components/Board";
import { ClueChip } from "../components/ClueChip";
import { formatCountdown } from "../components/duration";
import { errorMessage } from "../components/errorMessage";
import { FriendsToday } from "../components/Leaderboard";
import { plural } from "../components/plural";
import { StagePips } from "../components/StagePips";
import { toast } from "../components/Toasts";
import { About, Button, Card, Logo, NO_ROUND_ACCENT, Spinner } from "../components/ui";
import { api, type DailyPuzzle } from "../lib/api";
import { cn } from "../lib/cn";
import { dailyShareText, shareOrCopy } from "../lib/share";
import { STREAK_MILESTONES, getRecord, streakStatus, updateRecord, type DailyRecord } from "../lib/streak";
import { msToLocalMidnight, useMidnight } from "../lib/midnight";
import { sfx } from "../lib/sound";
import { confetti } from "../lib/confetti";
import { cachedMe, ensureProfile, friendUrl, social, type FriendRow } from "../lib/social";
import { AccountButton, AccountSheet } from "../components/Account";
import { isSignedIn, useAccount } from "../lib/auth";
import { applyGuessResult, loadDayState, rememberTodaysDaily, saveDayState, type DayState } from "./dailyGame";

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

  useEffect(() => {
    api
      .daily(requested)
      .then((p) => {
        setPuzzle(p);
        const start = loadDayState(p);
        setSt(start);
        if (p.day === p.today) {
          rememberTodaysDaily(p.day, start.done);
          // Finished on another device: this one's record counts it too (once a day).
          if (p.game?.done) updateRecord(p.day, start.solved ? start.stage : null);
        }
      })
      .catch((e) => setLoadError(errorMessage(e)));
  }, [requested]);

  useEffect(() => {
    if (st) saveDayState(st);
  }, [st]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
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
          const rec = updateRecord(puzzle.day, res.solved ? res.stage : null);
          // Streak news only for the guess that finished it here.
          const news = counted && res.solved;
          if (news && STREAK_MILESTONES.includes(rec.streak)) {
            setTimeout(() => {
              confetti({ count: 200, spread: 1.4 });
              toast(`🔥 ${rec.streak}-day streak! Keep it going tomorrow.`, "good", 4500);
            }, MILESTONE_DELAY_MS);
          } else if (news && rec.streak > 1) toast(`🔥 ${rec.streak}-day streak!`, "good", 3000);
          rememberTodaysDaily(puzzle.day, true);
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

  const record = getRecord();
  const streak = streakStatus();
  const triesLeft = puzzle.stages - st.stage;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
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
        <AccountButton compact className="ml-2" />
      </header>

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
          {st.attempts.length === 0 ? (
            <div className="panel-sm space-y-1.5 p-4 text-sm">
              <p className="font-display text-lg">How it works</p>
              <p className="font-bold text-muted">Guess the phrase from its first letters. You have {puzzle.stages} guesses.</p>
              <p className="font-bold text-muted">Each miss gives a hint: word lengths, then the clue, then letters. Words you get right stay green, so partial guesses help.</p>
            </div>
          ) : (
            <p className="text-center text-sm text-muted">
              {triesLeft} {plural(triesLeft, "guess", "guesses")} left. Each miss gives a hint. Correct words stay green.
            </p>
          )}
          <form onSubmit={submit} className={cn("flex gap-2", shake && "animate-shake")} key={shake}>
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, CONFIG.GUESS_MAX))}
              placeholder="Your guess"
              aria-label="Your guess"
              autoComplete="off"
              enterKeyHint="send"
              autoFocus
              className="h-14 w-full rounded-2xl field px-4 text-lg"
            />
            <Button type="submit" variant="crack" size="lg" disabled={busy || !text.trim()} aria-label="Send guess">
              {busy ? <Spinner /> : "↵"}
            </Button>
          </form>
        </>
      ) : (
        <DailyResult puzzle={puzzle} st={st} record={record} countdown={countdown} />
      )}

      {st.attempts.length > 0 && (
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
      )}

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
  const total = st.stats ? st.stats.s0 + st.stats.s1 + st.stats.s2 + st.stats.s3 + st.stats.s4 + st.stats.failed : 0;
  const dist = st.stats ? [st.stats.s0, st.stats.s1, st.stats.s2, st.stats.s3, st.stats.s4, st.stats.failed] : [];
  const max = Math.max(1, ...dist);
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
      <AccountSheet open={saveOpen} onClose={() => setSaveOpen(false)} />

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

      {st.stats && total > 0 && (
        <Card className="space-y-1.5">
          <p className="mb-2 text-sm text-muted">How {total} {plural(total, "player")} did today</p>
          {dist.map((n, i) => {
            const mine = i === (solvedStage ?? 5);
            return (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="w-4 text-right text-muted">{i < 5 ? i + 1 : "X"}</span>
                <div className="h-6 flex-1">
                  <div className={cn("flex h-full min-w-6 items-center justify-end rounded-md px-2 text-xs font-bold", mine ? "border-2 border-outline bg-crack text-white" : "border-2 border-outline bg-surface-2")} style={{ width: `${(n / max) * 100}%` }}>
                    {n}
                  </div>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {puzzle.day === puzzle.today && <p className="text-center text-sm text-muted">Next puzzle in {countdown}</p>}
    </motion.div>
  );
}
