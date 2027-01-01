import { type DailyResult, dayDate, untilText } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { confetti } from "../../shared/effects/confetti";
import { sfx } from "../../shared/effects/sound";
import { Board } from "../../shared/game/Board";
import { notCountedEntries } from "../../shared/play/play-session";
import { RevealColumns, RevealLists } from "../../shared/play/RevealLists";
import { cachedMe } from "../../shared/player/player";
import { ROUTES } from "../../shared/routing/routes";
import { shareOrCopy } from "../../shared/share/share";
import { useMidnight } from "../../shared/time/time";
import { plural } from "../../shared/ui/plural";
import { toast } from "../../shared/ui/Toasts";
import { Button, Stamp } from "../../shared/ui/ui";
import { AccountSheet, isSignedIn, useAccount } from "../account";
import { FriendsTodayCard, friendUrl } from "../friends";
import { ReminderCard } from "../notifications";
import { reportDailyEntry } from "./daily-api";
import { resumeDailyEntries } from "./daily-entries";
import { dailyShareText } from "./share-text";
import { rememberDailyPlayed } from "./streak";

const STREAK_MEANING = "Streak: days in a row you played the Daily, whatever you found.";
/** Streaks worth confetti. */
const STREAK_MILESTONES = [3, 7, 14, 30, 50, 100, 365];

/** The Daily just ended on this device: the streak it kept, with confetti at a milestone. */
export function celebrateStreak(streak: number) {
  if (STREAK_MILESTONES.includes(streak)) {
    confetti({ count: 200, spread: 1.4 });
    toast(`🔥 ${streak}-day streak! Keep it going tomorrow.`, "good", 4500);
  } else if (streak > 1) toast(`🔥 ${streak}-day streak!`, "good", 3000);
}

/**
 * After the Daily, on every device of the player: the count, the share, then the names with their reports (what didn't
 * count, only on the device it was entered on), then the streak, the ask to turn on reminders, and friends today, so a phone shows the names first.
 */
export function DailyResultView({ result }: { result: DailyResult }) {
  const [notCounted] = useState(() => notCountedEntries(resumeDailyEntries(result.day, result.initials, result.found)));
  useEffect(() => {
    rememberDailyPlayed(result);
    sfx.reveal();
  }, [result]);
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <RevealColumns
        result={
          <>
            <div className="flex flex-col items-center gap-4 pt-2">
              <Board initials={result.initials} size="sm" />
              <Stamp>
                {result.found.length} {plural(result.found.length, "name")}
              </Stamp>
            </div>
            <ShareCard result={result} />
          </>
        }
        names={
          <>
            <RevealLists found={result.found} notCounted={notCounted} othersFound={result.othersFound} missed={result.missed} onReport={(receipt) => reportDailyEntry({ day: result.day, receipt })} />
            <NextDaily />
          </>
        }
        afterNames={
          <>
            <StreakTiles streak={result.streak} best={result.best} />
            <ReminderCard />
            <SaveStreakPrompt day={result.day} />
            <FriendsTodayCard />
          </>
        }
      />
    </motion.div>
  );
}

/** The share text as it will be sent, and Share: a friend link along with it, so whoever opens it becomes a friend. */
function ShareCard({ result }: { result: DailyResult }) {
  const text = dailyShareText(result);
  const share = async () => {
    const me = cachedMe();
    const shared = await shareOrCopy({ text, url: me ? friendUrl(me.id) : `${location.origin}${ROUTES.daily}` });
    if (shared === "copied") toast("Result copied", "good");
  };
  return (
    <>
      <p className="panel p-4 text-center text-xl font-bold" data-testid="daily-share-text">
        {text}
      </p>
      <Button size="lg" variant="play" className="w-full" onClick={() => void share()}>
        Share result
      </Button>
    </>
  );
}

function StreakTiles({ streak, best }: { streak: number; best: number }) {
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-2 gap-2 text-center">
        {[
          ["Streak", streak],
          ["Best", best],
        ].map(([label, value]) => (
          <div key={label} className="panel-sm p-3">
            <div className="font-display text-2xl font-bold">{value}</div>
            <div className="text-xs text-muted">{label}</div>
          </div>
        ))}
      </div>
      <p className="text-center text-xs text-muted">{STREAK_MEANING}</p>
    </div>
  );
}

/** A guest's nudge to sign in, so the streak follows them to any device. */
function SaveStreakPrompt({ day }: { day: number }) {
  const account = useAccount();
  const [isOpen, setIsOpen] = useState(false);
  if (!account || isSignedIn(account) || account.available.length === 0) return null;
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} className="panel-sm flex w-full items-center justify-between gap-3 bg-surface-2 px-4 py-3 text-left transition hover:-translate-y-0.5">
        <span>
          <span className="block font-display text-lg">💾 Save your streak</span>
          <span className="block text-sm font-bold text-muted">Sign in so your results and streak follow you to any device.</span>
        </span>
        <span className="text-2xl" aria-hidden>
          →
        </span>
      </button>
      <AccountSheet open={isOpen} onClose={() => setIsOpen(false)} screen={{ dailyDate: dayDate(day) }} />
    </>
  );
}

/** When this device's next Daily comes out, kept current. */
export function NextDaily() {
  return <p className="text-center text-sm text-muted">Next Daily in {untilText(useMidnight())}</p>;
}
