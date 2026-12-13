import { CONFIG } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { FriendPicker } from "../components/FriendPicker";
import { NotifyPrompt } from "../components/NotifyPrompt";
import { Avatar } from "../components/Players";
import { QR } from "../components/QR";
import { toast } from "../components/Toasts";
import { Button, Card, Modal } from "../components/ui";
import { GameSettings, usePacks } from "../components/GameSettings";
import { cn } from "../lib/cn";
import { inviteToRoom, timeLeft } from "../lib/invites";
import { cachedMe } from "../lib/social";
import { useRoom } from "../lib/room";
import { inviteUrl, shareOrCopy } from "../lib/share";
import { sfx } from "../lib/sound";

export function LobbyScreen() {
  const { view, send, offset } = useRoom();
  const isHost = view.hostId === view.me;
  const [showQr, setShowQr] = useState(false);
  const host = view.players.find((p) => p.host);
  const connected = view.players.filter((p) => p.connected).length;
  const missing = Math.max(0, CONFIG.MIN_PLAYERS - connected);
  const prevCount = useRef(view.players.length);
  const [sheet, setSheet] = useState(false);
  // Players with a profile can invite their friends; guests share the code.
  const [player] = useState(() => !!cachedMe());
  const openInvites = view.invites.filter((i) => i.status === "open");
  const now = useNow(view.invites.length > 0);

  useEffect(() => {
    if (view.players.length > prevCount.current) sfx.join();
    prevCount.current = view.players.length;
  }, [view.players.length]);

  const share = async () => {
    const res = await shareOrCopy({ title: "Join my Initle room", text: `Join my Initle game! Code ${view.code}`, url: inviteUrl(view.code) });
    if (res === "copied") toast("Invite link copied", "good");
  };
  const invite = () => (player ? setSheet(true) : void share());

  const inviteFriends = async (ids: string[]) => {
    const { invited } = await inviteToRoom(view.code, ids);
    toast(invited.length ? `Invited ${invited.length} friend${invited.length > 1 ? "s" : ""}` : "They're already invited", invited.length ? "good" : "info");
    setSheet(false);
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <Card className="text-center">
        <p className="text-sm font-medium text-muted">Room code</p>
        <button onClick={() => setShowQr((s) => !s)} className="font-display text-6xl font-bold tracking-[0.25em]" aria-label="Show QR code">
          {view.code}
        </button>
        {showQr && (
          <div className="mt-3 flex justify-center">
            <QR value={inviteUrl(view.code)} />
          </div>
        )}
        <div className="mt-4 flex gap-2">
          <Button className="flex-1" onClick={invite}>
            Invite friends
          </Button>
          <Button variant="secondary" onClick={() => setShowQr((s) => !s)} aria-label="Toggle QR code">
            QR
          </Button>
        </div>
        <a href={`/stage/${view.code}`} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
          Everyone in one room? Open the TV screen ↗
        </a>
      </Card>

      <section aria-labelledby="players-h">
        <h2 id="players-h" className="mb-2 flex items-baseline justify-between px-1 font-display text-lg font-bold">
          Players{" "}
          <span className="text-sm font-normal text-muted">
            {view.players.length + openInvites.length}/{CONFIG.MAX_PLAYERS}
          </span>
        </h2>
        <ul className="grid grid-cols-2 gap-2">
          {view.players.map((p) => (
            <motion.li
              layout
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              key={p.id}
              className={cn("panel-sm flex items-center gap-2 p-2.5", p.id === view.me && "bg-surface-2")}
            >
              <Avatar player={p} dim={!p.connected} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{p.name}</div>
                <div className="text-xs text-muted">{p.host ? "👑 Host" : p.id === view.me ? "You" : p.connected ? "Ready" : "Away"}</div>
              </div>
              {isHost && p.id !== view.me && (
                <button
                  onClick={() => confirm(`Remove ${p.name} from the room?`) && send({ type: "kick", target: p.id })}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-bad/20 hover:text-bad"
                  aria-label={`Remove ${p.name}`}
                >
                  ×
                </button>
              )}
            </motion.li>
          ))}
          {view.invites.map((i) => (
            <li key={i.id} className="flex items-center gap-2 rounded-[1.1rem] border-[3px] border-dashed border-cream/25 p-2.5">
              <Avatar player={i} dim />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{i.name}</div>
                <div className={cn("text-xs", i.status === "declined" ? "text-bad" : "text-muted")}>{inviteLabel(i, now + offset)}</div>
              </div>
            </li>
          ))}
          {Array.from({ length: Math.max(0, missing - openInvites.length) }, (_, i) => (
            <li key={`empty${i}`} className="flex items-center justify-center rounded-[1.1rem] border-[3px] border-dashed border-cream/25 p-2.5 text-sm font-bold text-muted">
              Waiting…
            </li>
          ))}
        </ul>
      </section>

      <Card>
        <h2 className="mb-4 font-display text-2xl">Game settings</h2>
        {isHost ? <GameSettings view={view} send={send} canEdit /> : <SettingsSummary />}
      </Card>

      <div className="sticky bottom-14 z-10 mt-auto pt-2">
        {isHost ? (
          <Button size="lg" className="w-full shadow-2xl" disabled={missing > 0} onClick={() => send({ type: "start" })}>
            {missing > 0 ? `Need ${missing} more player${missing > 1 ? "s" : ""}` : "Start game"}
          </Button>
        ) : (
          <div className="panel-sm p-4 text-center font-bold text-muted">
            Waiting for {host?.name ?? "the host"} to start{missing > 0 ? ` (needs ${missing} more)` : ""}…
          </div>
        )}
      </div>

      <Modal open={sheet} onClose={() => setSheet(false)} title="Invite friends">
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="font-display text-xl">Friends</h3>
            <FriendPicker
              exclude={[...view.players.map((p) => p.friendId), ...openInvites.map((i) => i.friendId)].filter((x): x is string => !!x)}
              max={CONFIG.MAX_PLAYERS - view.players.length - openInvites.length}
              confirmLabel="Invite"
              onConfirm={inviteFriends}
            />
          </section>
          <section className="space-y-2">
            <h3 className="font-display text-xl">Anyone else</h3>
            <p className="text-sm text-muted">Anyone with the code can join: {view.code}</p>
            <Button variant="secondary" className="w-full" onClick={share}>
              Share link
            </Button>
          </section>
        </div>
      </Modal>
      {/* Asks once for notifications, the first time this player invites friends. Outside the sheet: a modal in a modal misplaces. */}
      {sheet && player && <NotifyPrompt />}
    </div>
  );
}

type LobbyInvite = ReturnType<typeof useRoom>["view"]["invites"][number];

function inviteLabel(i: LobbyInvite, now: number): string {
  // The view only turns "expired" when something else changes in the room, so check the clock too.
  if (i.status === "open" && i.expiresAt > now) return `Invited · ${timeLeft(i.expiresAt, now)}`;
  if (i.status === "accepted") return "On the way";
  if (i.status === "declined") return "Declined";
  return "No answer"; // expired
}

/** The clock, ticking every 15 s while `on` (invite time left). */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** What guests see instead of a wall of disabled controls. */
function SettingsSummary() {
  const { view } = useRoom();
  const st = view.settings;
  const host = view.players.find((p) => p.host);
  const types = (["crack", "fake"] as const).filter((t) => st[t]).map((t) => ({ crack: "Crack it", fake: "Fake it" })[t]);
  const speed = st.speed === "untimed" ? "No timer" : st.speed === "custom" ? `${Math.round(st.timers.stageMs / 1000)}s reveals` : st.speed[0]!.toUpperCase() + st.speed.slice(1);
  const builtIn = usePacks();
  const packs = st.packs.map((id) => view.packNames[id] ?? builtIn.find((p) => p.id === id)?.name ?? id);
  const rows: [string, string][] = [
    ["Rounds", String(st.rounds)],
    ["Round types", types.join(", ")],
    ["Speed", speed],
    ["Packs", packs.join(", ")],
  ];
  if (st.family) rows.push(["Family mode", "On"]);
  return (
    <div className="space-y-3">
      <p className="text-sm font-bold text-muted">{host?.name ?? "The host"} is setting up the game.</p>
      <dl className="divide-y-2 divide-outline/50 rounded-2xl bg-bg-deep px-4">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2.5">
            <dt className="font-bold text-muted">{k}</dt>
            <dd className="text-right font-extrabold">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
