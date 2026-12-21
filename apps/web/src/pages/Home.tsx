import { AVATARS, HOUR_MS, ROOM_CODE_ALPHABET, ROOM_CODE_MAX_LENGTH, ROOM_CODE_MIN_LENGTH, resetText, streakAtRiskText } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { AccountLine } from "../components/Account";
import { HowToPlay } from "../components/HowToPlay";
import { toast } from "../components/Toasts";
import { Button, Logo, Modal, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { declineInvite, myInvites, timeLeft, type MyInvite } from "../lib/invites";
import { onInviteMessage } from "../lib/push";
import { cachedMe, ensureProfile } from "../lib/player";
import { useInstall } from "../lib/pwa";
import { getIdentity, saveIdentity, suggestName } from "../lib/identity";
import { store } from "../lib/storage";
import { useStreakStatus } from "../lib/streak";
import { useMidnight } from "../lib/midnight";

export function NameAvatarPicker({
  name,
  avatar,
  onName,
  onAvatar,
  autoFocus,
  onSave,
  saving,
}: {
  name: string;
  avatar: string;
  onName: (v: string) => void;
  onAvatar: (v: string) => void;
  autoFocus?: boolean;
  /** When set, a Save button shows next to the name (Enter saves too). */
  onSave?: () => void;
  saving?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="btn3d flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-2 text-3xl"
          aria-label="Change avatar"
          aria-expanded={open}
        >
          {avatar}
        </button>
        <input
          value={name}
          onChange={(e) => onName(e.target.value.slice(0, 16))}
          placeholder="Your name"
          aria-label="Your name"
          autoFocus={autoFocus}
          autoComplete="nickname"
          maxLength={16}
          enterKeyHint={onSave ? "done" : undefined}
          onKeyDown={(e) => {
            if (onSave && e.key === "Enter") {
              e.preventDefault();
              onSave();
            }
          }}
          className="h-14 w-full min-w-0 rounded-2xl field px-4 text-lg"
        />
        {onSave && (
          <Button type="button" variant="secondary" className="h-14 shrink-0 px-4" onClick={onSave} disabled={saving}>
            {saving ? <Spinner /> : "Save"}
          </Button>
        )}
      </div>
      {open && (
        <div className="panel-sm grid grid-cols-8 gap-1 p-2" role="radiogroup" aria-label="Avatar">
          {AVATARS.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={a === avatar}
              onClick={() => {
                onAvatar(a);
                setOpen(false);
              }}
              className={`flex h-10 items-center justify-center rounded-xl text-2xl transition hover:bg-white/10 ${a === avatar ? "bg-set ring-[3px] ring-outline" : ""}`}
            >
              {a}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const codeChars = new RegExp(`[^${ROOM_CODE_ALPHABET}]`, "g");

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
    if (!clean.name) return toast("Pick a name first", "bad");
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
      toast((e as Error).message, "bad");
    } finally {
      setSaving(false);
    }
  }
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [howTo, setHowTo] = useState(false);
  const install = useInstall();
  const [installHelp, setInstallHelp] = useState(false);
  // Re-rendered every 30 s: the time left to the next Daily, and a new day's streak status after midnight (#91).
  const midnight = useMidnight(30_000);
  const streak = useStreakStatus();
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
    const last = store.get<{ code: string; at: number } | null>("initle:lastRoom", null);
    if (!last || Date.now() - last.at > 6 * HOUR_MS) return;
    api
      .roomStatus(last.code)
      .then((s) => s.exists && s.phase !== "lobby" && setLastRoom(last.code))
      .catch(() => {});
  }, []);

  const persist = () => saveIdentity({ name: name.trim(), avatar });
  const needName = () => {
    if (name.trim()) return false;
    toast("Pick a name first", "bad");
    return true;
  };

  async function create() {
    if (needName()) return;
    persist();
    setBusy("create");
    try {
      const { code } = await api.createRoom();
      store.set("initle:hosting", code);
      navigate(`/r/${code}`);
    } catch (e) {
      toast((e as Error).message, "bad");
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
      navigate(`/r/${code}`);
    } catch (err) {
      toast((err as Error).message, "bad");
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
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(codeChars, "").slice(0, ROOM_CODE_MAX_LENGTH))}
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

      {lastRoom && (
        <Link to={`/r/${lastRoom}`}>
          <div className="panel flex items-center justify-between bg-good p-5 text-outline transition hover:-translate-y-0.5">
            <div>
              <div className="font-display text-2xl">Game in progress!</div>
              <div className="text-sm font-bold opacity-75">Rejoin room {lastRoom}. Your score is saved.</div>
            </div>
            <span className="text-3xl" aria-hidden>
              →
            </span>
          </div>
        </Link>
      )}

      {invites.length > 0 && <InvitesStrip invites={invites} onDecline={(id) => setInvites((l) => l.filter((i) => i.id !== id))} />}

      <div className="grid grid-cols-2 gap-3">
        <Link to="/daily" className="group">
          <motion.div whileTap={{ scale: 0.97 }} className="panel flex h-full flex-col gap-1 bg-crack p-4 transition group-hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="font-display text-2xl text-shadow-hard">Daily</span>
              {streak.streak > 0 && <span className="rounded-lg border-2 border-outline bg-set px-1.5 font-display text-sm text-outline">🔥 {streak.streak}</span>}
            </div>
            <span className="text-sm font-bold text-white/90">
              {streak.playedToday ? "Done today. See you tomorrow!" : streak.atRisk ? `${streakAtRiskText(streak.streak)}!` : "One puzzle a day. Start a streak!"}
            </span>
            <span className="text-xs font-bold text-white/75" data-testid="daily-reset">
              {resetText(midnight)}
            </span>
          </motion.div>
        </Link>
        <Link to="/solo" className="group">
          <motion.div whileTap={{ scale: 0.97 }} className="panel flex h-full flex-col gap-1 bg-fake p-4 transition group-hover:-translate-y-0.5">
            <span className="font-display text-2xl text-shadow-hard">Solo</span>
            <span className="text-sm font-bold text-white/90">Endless puzzles at your own pace</span>
          </motion.div>
        </Link>
      </div>

      <Link to="/play" className="group -mt-3">
        <motion.div whileTap={{ scale: 0.98 }} className="panel-sm flex items-center justify-between bg-set px-4 py-3 text-outline transition group-hover:-translate-y-0.5">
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
            <span className="block text-sm font-bold text-muted">See who cracked today's Daily fastest</span>
          </span>
          <span className="text-2xl" aria-hidden>
            →
          </span>
        </motion.div>
      </Link>


      <nav className="mt-auto flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-extrabold text-muted">
        <button onClick={() => setHowTo(true)} className="underline-offset-4 hover:text-ink hover:underline">
          How to play
        </button>
        <button
          onClick={async () => {
            try {
              const { code } = await api.createRoom();
              navigate(`/stage/${code}`);
            } catch (e) {
              toast((e as Error).message, "bad");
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
        <Link to="/privacy" className="underline-offset-4 hover:text-ink hover:underline">
          Privacy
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

      <Modal open={howTo} onClose={() => setHowTo(false)} title="How to play">
        <HowToPlay />
      </Modal>
    </main>
  );
}

/** Open invites from friends, newest first. Play joins the room, then accepts. */
function InvitesStrip({ invites, onDecline }: { invites: MyInvite[]; onDecline: (id: string) => void }) {
  const [now] = useState(Date.now);
  return (
    <section aria-label="Invites" className="panel space-y-2 bg-fake p-4">
      <h2 className="font-display text-2xl text-shadow-hard">Invites</h2>
      <ul className="space-y-2">
        {invites.map((i) => (
          <li key={i.id} className="flex items-center gap-3 rounded-2xl border-[3px] border-outline bg-surface-2 px-3 py-2">
            <span className="text-2xl" aria-hidden>
              {i.from.avatar}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{i.from.name} invited you</span>
              <span className="block text-xs text-muted">
                Room {i.room} · {timeLeft(i.expiresAt, now)}
              </span>
            </span>
            <Link to={`/r/${i.room}?invite=${i.id}`} className="btn3d flex h-10 items-center rounded-xl bg-set px-4 font-display text-lg text-outline">
              Play
            </Link>
            <button
              onClick={() => {
                onDecline(i.id);
                declineInvite(i.id).catch(() => {});
              }}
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
