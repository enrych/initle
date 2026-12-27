import { ROOM_CODE_ALPHABET, ROOM_CODE_MAX_LENGTH, ROOM_CODE_MIN_LENGTH, resetText, streakAtRiskText, type MyInvite } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { AccountLine } from "../account/Account";
import { FeedbackSheet } from "../feedback/FeedbackSheet";
import { Avatar } from "../../shared/ui/Avatar";
import { errorMessage } from "../../shared/ui/errorMessage";
import { NAME_MISSING, NameAvatarPicker } from "../../shared/ui/NameAvatarPicker";
import { roomPath, stagePath } from "../../shared/routing/routes";
import { HowToPlay } from "../../shared/game/HowToPlay";
import { toast } from "../../shared/ui/Toasts";
import { Button, Logo, Modal, Spinner } from "../../shared/ui/ui";
import { api } from "../../shared/api/api";
import { declineInvite, myInvites, timeLeft } from "../invites/invites";
import { onInviteMessage } from "../notifications/push";
import { cachedMe, ensureProfile } from "../../shared/player/player";
import { useInstall } from "../../shared/pwa/pwa";
import { getIdentity, saveIdentity, suggestName } from "../../shared/player/identity";
import { useStreakStatus } from "../daily/streak";
import { useMidnight } from "../../shared/time/time";
import { findRecentRoom } from "../room/lastRoom";

const NOT_ROOM_CODE_CHARS = new RegExp(`[^${ROOM_CODE_ALPHABET}]`, "g");

export function Home() {
  const navigate = useNavigate();
  const initial = getIdentity();
  const [name, setName] = useState(initial.name || cachedMe()?.name || suggestName());
  const [avatar, setAvatar] = useState(initial.avatar);
  const [saved, setSaved] = useState({ name: initial.name, avatar: initial.avatar });
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== saved.name;

  /** Save on this device and, for players with a profile (friends, leaderboards), on the server. */
  async function saveProfile(next: { name: string; avatar: string }) {
    const clean = { name: next.name.trim(), avatar: next.avatar };
    if (!clean.name) return toast(NAME_MISSING, "bad");
    const before = getIdentity();
    saveIdentity(clean);
    setSaving(true);
    try {
      if (cachedMe()) await ensureProfile();
      setName(clean.name);
      setSaved(clean);
      toast("Saved", "good");
    } catch (e) {
      saveIdentity({ name: before.name, avatar: before.avatar });
      toast(errorMessage(e), "bad");
    } finally {
      setSaving(false);
    }
  }
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [lastRoom, setLastRoom] = useState<string | null>(null);
  const [invites, setInvites] = useState<MyInvite[]>([]);

  // Open invites from friends: the fallback for devices without push (and a reminder for those with it).
  useEffect(() => {
    if (!cachedMe()) return;
    const load = () => myInvites().then(setInvites).catch(() => {});
    load();
    return onInviteMessage(load);
  }, []);

  // Offer to rejoin a room you were recently in (closed tab, phone locked, crash).
  useEffect(() => {
    const recent = findRecentRoom();
    if (!recent) return;
    api
      .roomStatus(recent)
      .then((s) => s.exists && s.phase !== "lobby" && setLastRoom(recent))
      .catch(() => {});
  }, []);

  const persist = () => saveIdentity({ name: name.trim(), avatar });
  const needName = () => {
    if (name.trim()) return false;
    toast(NAME_MISSING, "bad");
    return true;
  };

  async function create() {
    if (needName()) return;
    persist();
    setBusy("create");
    try {
      const { code } = await api.createRoom();
      navigate(roomPath(code));
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setBusy(null);
    }
  }

  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    if (needName()) return;
    if (code.length < ROOM_CODE_MIN_LENGTH) return toast(`Room codes are ${ROOM_CODE_MIN_LENGTH} letters or more`, "bad");
    persist();
    setBusy("join");
    try {
      const status = await api.roomStatus(code);
      if (!status.exists) return toast(`No room called ${code}`, "bad");
      if (status.full) return toast("That room is full", "bad");
      navigate(roomPath(code));
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 px-4 py-8 safe-bottom">
      <header className="flex flex-col items-center gap-3 pt-4 text-center">
        <Logo size="lg" />
      </header>

      <section className="space-y-3">
        <NameAvatarPicker
          name={name}
          avatar={avatar}
          onName={setName}
          onAvatar={(a) => {
            setAvatar(a);
            void saveProfile({ name: saved.name || name, avatar: a });
          }}
          onSave={dirty ? () => void saveProfile({ name, avatar }) : undefined}
          saving={saving}
        />
        <AccountLine />
        <Button size="lg" className="w-full" onClick={create} disabled={busy !== null}>
          {busy === "create" ? <Spinner /> : "Create a room"}
        </Button>
        <form onSubmit={join} className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(NOT_ROOM_CODE_CHARS, "").slice(0, ROOM_CODE_MAX_LENGTH))}
            placeholder="CODE"
            aria-label="Room code"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            className="h-14 w-full rounded-2xl field px-4 text-center font-display text-2xl font-bold tracking-[0.4em] placeholder:tracking-[0.3em]"
          />
          <Button type="submit" variant="secondary" size="lg" disabled={busy !== null || code.length < ROOM_CODE_MIN_LENGTH}>
            {busy === "join" ? <Spinner /> : "Join"}
          </Button>
        </form>
      </section>

      {lastRoom && <RejoinCard code={lastRoom} />}

      {invites.length > 0 && <InvitesStrip invites={invites} onDecline={(id) => setInvites((l) => l.filter((i) => i.id !== id))} />}

      <PlayModes />

      <HomeFooter />
    </main>
  );
}

/** Open invites from friends, newest first. Play joins the room, then accepts. */
function InvitesStrip({ invites, onDecline }: { invites: MyInvite[]; onDecline: (id: string) => void }) {
  const [now] = useState(Date.now);
  return (
    <section aria-label="Invites" className="panel space-y-2 bg-accent p-4">
      <h2 className="font-display text-2xl text-shadow-hard">Invites</h2>
      <ul className="space-y-2">
        {invites.map((i) => (
          <li key={i.id} className="flex items-center gap-3 rounded-2xl border-[3px] border-outline bg-surface-2 px-3 py-2">
            <Avatar avatar={i.from.avatar} className="size-8 text-2xl" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{i.from.name} invited you</span>
              <span className="block text-xs text-muted">
                Room {i.room} · {timeLeft(i.expiresAt, now)}
              </span>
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
    <Link to={roomPath(code)}>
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

/** Daily, Solo, playing with friends and the leaderboards: one card each. */
function PlayModes() {
  // Re-rendered every 30 s: the time left to the next Daily, and a new day's streak status after midnight.
  const midnight = useMidnight(30_000);
  const streak = useStreakStatus();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Link to="/daily" className="group">
          <motion.div whileTap={{ scale: 0.97 }} className="panel flex h-full flex-col gap-1 bg-play p-4 transition group-hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="font-display text-2xl text-shadow-hard">Daily</span>
              {streak.streak > 0 && <span className="rounded-lg border-2 border-outline bg-primary px-1.5 font-display text-sm text-outline">🔥 {streak.streak}</span>}
            </div>
            <span className="text-sm font-bold text-white/90">
              {streak.playedToday ? "Done today. See you tomorrow!" : streak.atRisk ? `${streakAtRiskText(streak.streak)}!` : "New initials every day. Start a streak!"}
            </span>
            <span className="text-xs font-bold text-white/75" data-testid="daily-reset">
              {resetText(midnight)}
            </span>
          </motion.div>
        </Link>
        <Link to="/solo" className="group">
          <motion.div whileTap={{ scale: 0.97 }} className="panel flex h-full flex-col gap-1 bg-accent p-4 transition group-hover:-translate-y-0.5">
            <span className="font-display text-2xl text-shadow-hard">Solo</span>
            <span className="text-sm font-bold text-white/90">Random initials against the clock</span>
          </motion.div>
        </Link>
      </div>

      <Link to="/play" className="group -mt-3">
        <motion.div whileTap={{ scale: 0.98 }} className="panel-sm flex items-center justify-between bg-primary px-4 py-3 text-outline transition group-hover:-translate-y-0.5">
          <span>
            <span className="block font-display text-xl">⚔️ Play with friends</span>
            <span className="block text-sm font-bold opacity-75">Pick friends, start a room. They get a buzz.</span>
          </span>
          <span className="text-2xl" aria-hidden>
            →
          </span>
        </motion.div>
      </Link>

      <Link to="/friends" className="group -mt-3">
        <motion.div whileTap={{ scale: 0.98 }} className="panel-sm flex items-center justify-between bg-surface-2 px-4 py-3 transition group-hover:-translate-y-0.5">
          <span>
            <span className="block font-display text-xl">🏆 Friends &amp; leaderboards</span>
            <span className="block text-sm font-bold text-muted">See your friends and the longest streaks</span>
          </span>
          <span className="text-2xl" aria-hidden>
            →
          </span>
        </motion.div>
      </Link>
    </>
  );
}

/** How to play, hosting on a TV, installing, privacy, about. */
function HomeFooter() {
  const navigate = useNavigate();
  const [howTo, setHowTo] = useState(false);
  const install = useInstall();
  const [installHelp, setInstallHelp] = useState(false);
  const [feedback, setFeedback] = useState(false);
  return (
    <>
      <nav className="mt-auto flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-extrabold text-muted">
        <button onClick={() => setHowTo(true)} className="underline-offset-4 hover:text-ink hover:underline">
          How to play
        </button>
        <button
          onClick={async () => {
            try {
              const { code } = await api.createRoom();
              navigate(stagePath(code));
            } catch (e) {
              toast(errorMessage(e), "bad");
            }
          }}
          className="underline-offset-4 hover:text-ink hover:underline"
        >
          Host on a TV
        </button>
        {install.available && (
          <button onClick={async () => (await install.prompt()) || setInstallHelp(true)} className="underline-offset-4 hover:text-ink hover:underline">
            Install the app
          </button>
        )}
        <button onClick={() => setFeedback(true)} className="underline-offset-4 hover:text-ink hover:underline">
          Send feedback
        </button>
        <Link to="/privacy" className="underline-offset-4 hover:text-ink hover:underline">
          Privacy
        </Link>
        <Link to="/about" className="underline-offset-4 hover:text-ink hover:underline">
          About
        </Link>
      </nav>
      <Modal open={installHelp} onClose={() => setInstallHelp(false)} title="Install Initle">
        <ol className="list-decimal space-y-2 pl-6 text-left">
          {install.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">Initle then opens full screen from its own icon, like any other app. It's free and takes almost no space.</p>
      </Modal>

      <FeedbackSheet open={feedback} onClose={() => setFeedback(false)} />

      <Modal open={howTo} onClose={() => setHowTo(false)} title="How to play">
        <HowToPlay />
      </Modal>
    </>
  );
}
