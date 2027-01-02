import { resetText, streakAtRiskText, type MyInvite } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../shared/api/api";
import { GAME_RULE } from "../../shared/game/example";
import { GameExample } from "../../shared/game/GameExample";
import { NameKindChips } from "../../shared/game/NameKindChips";
import { cachedMe } from "../../shared/player/player";
import { ROUTES, roomPath } from "../../shared/routing/routes";
import { useMidnight } from "../../shared/time/time";
import { Avatar } from "../../shared/ui/Avatar";
import { cn } from "../../shared/ui/cn";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { CTA_WIDTH } from "../../shared/ui/ui";
import { type StreakStatus, useStreakStatus } from "../daily";
import { declineInvite, myInvites } from "../invites";
import { onInviteMessage } from "../notifications";
import { findRecentRoom } from "../room";
import { HomeFooter } from "./HomeFooter";
import { TopBar } from "./TopBar";

/** How often the time left to the next Daily is redrawn. */
const DAILY_CLOCK_TICK_MS = 30_000;

/**
 * The game at a glance and every way into it, as one centred column at every size: the example initials as the hero,
 * then the Daily, then Solo and Play with friends side by side. Centred on tall screens, and larger on laptops.
 */
export function Home() {
  const lastRoom = useRoomToRejoin();
  const { invites, forgetInvite } = useInvites();
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 pt-3 safe-bottom md:max-w-5xl md:px-8 md:pt-6">
      <TopBar />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 md:max-w-xl md:justify-center md:gap-8">
        {lastRoom && <RejoinCard code={lastRoom} />}
        {invites.length > 0 && <InvitesStrip invites={invites} onDecline={forgetInvite} />}
        <div className="flex flex-col items-center gap-4">
          <h1 className="text-center font-display text-2xl leading-tight text-balance text-shadow-hard md:w-3xl md:text-4xl">{GAME_RULE}</h1>
          <GameExample size="xl" className="w-full" />
          <NameKindChips size="sm" className="-mt-1.5 w-full md:-mt-2" />
        </div>
        <div className={cn("space-y-2", CTA_WIDTH)}>
          <DailyButton />
          <DailyReset />
        </div>
        <div className={cn("grid grid-cols-2 gap-3 max-[340px]:grid-cols-1 md:gap-4", CTA_WIDTH)}>
          <SoloTile />
          <PlayWithFriendsTile />
        </div>
      </main>
      <HomeFooter />
    </div>
  );
}

/** A room you were recently in that is still being played (closed tab, phone locked, crash), to go back to. */
function useRoomToRejoin(): string | null {
  const [room, setRoom] = useState<string | null>(null);
  useEffect(() => {
    const recent = findRecentRoom();
    if (!recent) return;
    api
      .roomStatus(recent)
      .then((status) => status.exists && status.phase !== "lobby" && setRoom(recent))
      .catch(() => {});
  }, []);
  return room;
}

/** Open invites from friends: the fallback for devices without push (and a reminder for those with it). */
function useInvites() {
  const [invites, setInvites] = useState<MyInvite[]>([]);
  useEffect(() => {
    if (!cachedMe()) return;
    const load = () => myInvites().then(setInvites).catch(() => {});
    load();
    return onInviteMessage(load);
  }, []);
  const forgetInvite = (id: string) => setInvites((list) => list.filter((invite) => invite.id !== id));
  return { invites, forgetInvite };
}

/** The main way in: today's Daily and your streak. */
function DailyButton() {
  const streak = useStreakStatus();
  return (
    <Link to={ROUTES.daily} className="btn3d flex flex-col items-center gap-1 rounded-3xl bg-play px-5 py-5 text-center text-white md:py-6">
      <span className="flex items-center gap-3">
        <span className="font-display text-3xl text-shadow-hard md:text-4xl">{streak.playedToday ? "See today's Daily" : "Play today's Daily"}</span>
        {streak.streak > 0 && <span className="shrink-0 rounded-lg border-2 border-outline bg-primary px-1.5 font-display text-base text-outline md:text-lg">🔥 {streak.streak}</span>}
      </span>
      <span className="text-sm font-bold text-white/90 md:text-base">{dailyNote(streak)}</span>
    </Link>
  );
}

function dailyNote(streak: StreakStatus): string {
  if (streak.playedToday) return "Done today. See you tomorrow!";
  if (streak.atRisk) return `${streakAtRiskText(streak.streak)}!`;
  return "New initials every day. Start a streak!";
}

/** When the next Daily's initials come. */
function DailyReset() {
  const msToMidnight = useMidnight(DAILY_CLOCK_TICK_MS);
  return (
    <p className="text-center text-xs font-bold text-muted md:text-sm" data-testid="daily-reset">
      {resetText(msToMidnight)}
    </p>
  );
}

function SoloTile() {
  return <WayInTile to={ROUTES.solo} icon="⏱️" title="Solo" subtitle="Beat the clock" className="bg-accent" />;
}

function PlayWithFriendsTile() {
  return <WayInTile to={ROUTES.play} icon="🎉" title="Play with friends" subtitle="Make or join a room" className="bg-primary text-outline" />;
}

/** A way into the game after the Daily: an icon, its name and a short line on what it is. `className`: its colours. */
function WayInTile({ to, icon, title, subtitle, className }: { to: string; icon: string; title: string; subtitle: string; className: string }) {
  return (
    <Link to={to} className="group block h-full">
      <motion.span whileTap={{ scale: 0.97 }} className={cn("panel-sm flex h-full flex-col items-center justify-center gap-1 px-3 py-3 text-center transition group-hover:-translate-y-0.5 md:py-4", className)}>
        <span className="text-3xl md:text-4xl" aria-hidden>
          {icon}
        </span>
        <span className="font-display text-xl leading-tight md:text-2xl">{title}</span>
        <span className="text-xs font-bold opacity-90 md:text-sm">{subtitle}</span>
      </motion.span>
    </Link>
  );
}

/** Open invites from friends, newest first. Play joins the room, then accepts. */
function InvitesStrip({ invites, onDecline }: { invites: MyInvite[]; onDecline: (id: string) => void }) {
  return (
    <section aria-label="Invites" className="panel space-y-2 bg-accent p-4">
      <h2 className="font-display text-2xl text-shadow-hard">Invites</h2>
      <ul className="space-y-2">
        {invites.map((i) => (
          <li key={i.id} className="flex items-center gap-3 rounded-2xl border-[3px] border-outline bg-surface-2 px-3 py-2">
            <Avatar name={i.from.name} photoUrl={i.from.photoUrl} className="size-8 text-sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{i.from.name} invited you</span>
              <span className="block text-xs text-muted">Room {i.room}</span>
            </span>
            <Link to={roomPath(i.room, i.id)} className="btn3d flex h-10 items-center rounded-xl bg-primary px-4 font-display text-lg text-outline">
              Play
            </Link>
            <button
              onClick={() =>
                declineInvite(i.id)
                  .then(() => onDecline(i.id))
                  .catch((e) => toast(errorMessage(e, "Couldn't decline that invite. Try again."), "bad"))
              }
              className="flex h-10 w-8 items-center justify-center text-muted hover:text-bad"
              aria-label={`Decline ${i.from.name}'s invite`}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RejoinCard({ code }: { code: string }) {
  return (
    <Link to={roomPath(code)} className="block">
      <div className="panel flex items-center justify-between bg-good p-5 text-outline transition hover:-translate-y-0.5">
        <div>
          <div className="font-display text-2xl">Game in progress!</div>
          <div className="text-sm font-bold opacity-75">Rejoin room {code}. Your score is saved.</div>
        </div>
        <span className="text-3xl" aria-hidden>
          →
        </span>
      </div>
    </Link>
  );
}
