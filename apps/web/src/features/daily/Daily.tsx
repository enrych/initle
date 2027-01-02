import { type DailyGame, type DailyToday, ENTRY_NOT_CHECKED, dayDate, streakAtRiskText } from "@initle/core/client";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { CountAndClock } from "../../shared/play/CountAndClock";
import { PlayScreen } from "../../shared/play/PlayScreen";
import { StuckHintLine } from "../../shared/play/StuckHint";
import { REVEAL_PAGE_WIDTH } from "../../shared/play/RevealLists";
import { type PlayEntry, foundEntries, usePlaySession } from "../../shared/play/play-session";
import { ROUTES } from "../../shared/routing/routes";
import { cn } from "../../shared/ui/cn";
import { leastClockOffset, useDeadlinePassed } from "../../shared/time/time";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { PreGame, StartButton } from "../../shared/play/PreGame";
import { HowToPlayGuide } from "../../shared/game/HowToPlayGuide";
import { useFirstGameGuide } from "../../shared/game/first-game-guide";
import { Button, CTA_WIDTH, Card, Chip, Logo, Spinner } from "../../shared/ui/ui";
import { AccountButton } from "../account";
import { checkDailyEntry, loadDailySeconds, loadDailyToday, loadEndedDailyGame, startDailyGame } from "./daily-api";
import { keepDailyEntries, resumeDailyEntries } from "./daily-entries";
import { DailyResultView, NextDaily, celebrateStreak } from "./DailyResult";
import { useStreakStatus } from "./streak";

/** Today's Daily as the server last answered it, and how far the server's clock is ahead of this one. */
type Loaded = { today: DailyToday; clockOffset: number };

/** The Daily: today's initials, the same for everyone; one go against the clock, then the result to share. */
export function DailyPage() {
  const daily = useDaily();
  const day = daily.loaded ? dayOf(daily.loaded.today) : null;
  return (
    <main className={cn("mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-4 safe-bottom md:max-w-xl md:py-6", daily.loaded?.today.status === "ended" && REVEAL_PAGE_WIDTH)}>
      <DailyHeader day={day} />
      {daily.error && <LoadFailed message={daily.error} onRetry={daily.retry} />}
      {!daily.error && !daily.loaded && (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="h-8 w-8" />
        </div>
      )}
      {daily.loaded && <DailyStage loaded={daily.loaded} onStart={daily.start} onTimeUp={daily.finish} />}
    </main>
  );
}

function dayOf(today: DailyToday): number {
  if (today.status === "playing") return today.game.day;
  if (today.status === "ended") return today.result.day;
  return today.day;
}

/**
 * Loads today's Daily, then moves it on: Start (or resume), and the end once the time is up. A failed load or end
 * shows Try again; a failed start says so and leaves Start.
 */
function useDaily() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const retryLast = useRef(() => {});

  const load = async (ask: () => Promise<DailyToday>) => {
    const today = await ask();
    setLoaded({ today, clockOffset: today.status === "playing" ? leastClockOffset(today.serverNow) : 0 });
  };
  const attempt = (run: () => Promise<void>) => {
    retryLast.current = () => attempt(run);
    setError(null);
    run().catch((e: unknown) => setError(errorMessage(e, "Couldn't reach the Daily. Try again.")));
  };
  useEffect(() => attempt(() => load(loadDailyToday)), []);

  return {
    loaded,
    error,
    retry: () => retryLast.current(),
    start: () => load(startDailyGame).catch((e: unknown) => toast(errorMessage(e, "Couldn't start the Daily. Try again."), "bad")),
    finish: (day: number) =>
      attempt(async () => {
        const game = await loadEndedDailyGame(day);
        if (game.status !== "ended") throw new Error("The Daily hasn't ended yet. Try again.");
        setLoaded({ today: game, clockOffset: 0 });
        celebrateStreak(game.result.streak);
      }),
  };
}

function DailyStage({ loaded, onStart, onTimeUp }: { loaded: Loaded; onStart: () => Promise<void>; onTimeUp: (day: number) => void }) {
  const { today } = loaded;
  if (today.status === "not_ready") return <NotReady />;
  if (today.status === "not_started") return <DailyIntro seconds={today.seconds} onStart={onStart} />;
  if (today.status === "playing") return <DailyGameScreen game={today.game} clockOffset={loaded.clockOffset} onTimeUp={() => onTimeUp(today.game.day)} />;
  return <DailyResultView result={today.result} />;
}

function DailyHeader({ day }: { day: number | null }) {
  const streak = useStreakStatus();
  return (
    <header className="flex items-center justify-between">
      <Link to={ROUTES.home} aria-label="Home">
        <Logo size="sm" still />
      </Link>
      <div className="flex items-center gap-2">
        {streak.streak > 0 && (
          <span className="rounded-lg border-2 border-outline bg-primary px-1.5 font-display text-sm text-outline" title="Daily streak">
            🔥 {streak.streak}
          </span>
        )}
        <span className="whitespace-nowrap font-display text-2xl text-shadow-hard">{day === null ? "Daily" : `Daily #${day}`}</span>
        <AccountButton className="ml-1" screen={day === null ? undefined : { dailyDate: dayDate(day) }} />
      </div>
    </header>
  );
}

function NotReady() {
  return (
    <Card className="space-y-2 text-center">
      <h1 className="font-display text-2xl">The Daily</h1>
      <p className="font-bold text-muted">Today's initials aren't ready yet. Check back in a little while.</p>
      <Link to={ROUTES.solo} className="inline-block font-bold underline">
        Practise with Solo meanwhile
      </Link>
    </Card>
  );
}

/**
 * Before the game: today's initials face down, what the game is as chips, the streak at stake, and Start. The initials
 * stay hidden, their length too, until the clock starts. Before this device's first game, the guide over it: its Start
 * is this Start, and closing it starts nothing.
 */
function DailyIntro({ seconds, onStart }: { seconds: number; onStart: () => Promise<void> }) {
  const [isStarting, setIsStarting] = useState(false);
  const streak = useStreakStatus();
  const guide = useFirstGameGuide();
  const start = async () => {
    setIsStarting(true);
    await onStart();
    setIsStarting(false);
  };
  return (
    <PreGame title="The Daily" boardLabel="Today's initials, hidden until you start">
      <ul className="flex flex-wrap justify-center gap-2" aria-label="The Daily">
        <li>
          <Chip icon="⏱️">{seconds} s</Chip>
        </li>
        <li>
          <Chip icon="🎯">1 go</Chip>
        </li>
        <li>
          <Chip icon="🌍">Same for everyone</Chip>
        </li>
      </ul>
      <div className={cn("space-y-2", CTA_WIDTH)}>
        <StartButton variant="play" isStarting={isStarting} onClick={() => void start()} />
        {streak.atRisk && <p className="text-center text-sm font-bold md:text-base">🔥 {streakAtRiskText(streak.streak)}</p>}
        <NextDaily />
      </div>
      <HowToPlayGuide open={guide.isOpen} onClose={guide.close} loadDailySeconds={loadDailySeconds} onStart={() => void start()} />
    </PreGame>
  );
}

/**
 * The game while its clock runs, picked up where it stands after a reload. This device keeps its entries as they
 * change; the game ends when the time is up and the last entry sent has its result.
 */
function DailyGameScreen({ game, clockOffset, onTimeUp }: { game: DailyGame; clockOffset: number; onTimeUp: () => void }) {
  const [resumed] = useState(() => resumeDailyEntries(game.day, game.initials, game.found));
  const play = usePlaySession((text) => checkDailyEntry({ day: game.day, text }), resumed);
  const isTimeUp = useDeadlinePassed(game.endsAt, clockOffset);
  const hasEnded = isTimeUp && !play.isChecking;
  useKeptEntries(game.day, game.initials, play.entries);
  useEffect(() => {
    if (hasEnded) onTimeUp();
  }, [hasEnded]);

  const submit = () => void play.submit().catch((e: unknown) => toast(errorMessage(e, ENTRY_NOT_CHECKED), "bad"));
  const found = foundEntries(play.entries).length;
  const header = <CountAndClock found={found} deadline={game.endsAt} clockOffset={clockOffset} durationMs={game.endsAt - game.startedAt} />;
  const hint = <StuckHintLine initials={game.initials} shownWithMsLeft={game.stuckHintShownWithMsLeft} deadline={game.endsAt} clockOffset={clockOffset} found={found} />;
  return <PlayScreen initials={game.initials} header={header} hint={hint} play={play} onType={play.type} onSubmit={submit} />;
}

function useKeptEntries(day: number, initials: string, entries: PlayEntry[]) {
  const kept = useRef(entries);
  useEffect(() => {
    if (entries === kept.current) return;
    kept.current = entries;
    keepDailyEntries(day, initials, entries);
  }, [day, initials, entries]);
}

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <p className="font-bold">{message}</p>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
