import { CONFIG } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { formatRaceLength } from "../../../shared/time/duration";
import { GameSettings } from "../GameSettings";
import { BuzzNote, useRoomInvite } from "../InviteSheet";
import { isInviteLive, liveInvites } from "../liveInvites";
import { useNow } from "../../../shared/time/time";
import { stagePath } from "../../../shared/routing/routes";
import { Avatar, YOU } from "../Players";
import { plural } from "../../../shared/ui/plural";
import { QR } from "../QR";
import { MODES, speedSummary } from "../settingsLabels";
import { Button, Card, ROUND_META } from "../../../shared/ui/ui";
import { usePacks } from "../../../shared/game/usePacks";
import { cn } from "../../../shared/ui/cn";
import { timeLeft } from "../../invites/invites";
import { useRoom } from "../room";
import { inviteUrl } from "../../../shared/share/share";
import { sfx } from "../../../shared/effects/sound";

/** How often the invites' time left updates. */
const INVITE_CLOCK_TICK_MS = 15_000;

export function LobbyScreen() {
  const { view, send, offset } = useRoom();
  const isHost = view.hostId === view.me;
  const connected = view.players.filter((p) => p.connected).length;
  const missing = Math.max(0, CONFIG.MIN_PLAYERS - connected);
  const prevCount = useRef(view.players.length);
  const { invite, share, sheet } = useRoomInvite();
  const now = useNow(view.invites.length > 0 ? INVITE_CLOCK_TICK_MS : null) + offset;
  const openInvites = liveInvites(view, now);

  useEffect(() => {
    if (view.players.length > prevCount.current) sfx.join();
    prevCount.current = view.players.length;
  }, [view.players.length]);

  return (
    <div className="flex flex-1 flex-col gap-4">
      <RoomCodeCard onInvite={invite} />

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
                <div className="text-xs text-muted">{p.host ? "👑 Host" : p.id === view.me ? YOU : p.connected ? "Ready" : "Away"}</div>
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
                <div className={cn("text-xs", i.status === "declined" ? "text-bad" : "text-muted")}>{inviteLabel(i, now)}</div>
                {isInviteLive(i, now) && i.notified !== undefined && <BuzzNote notified={i.notified} share={share} />}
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

      <StartBar missing={missing} />

      {sheet}
    </div>
  );
}

type LobbyInvite = ReturnType<typeof useRoom>["view"]["invites"][number];

function inviteLabel(invite: LobbyInvite, now: number): string {
  if (isInviteLive(invite, now)) return `Invited · ${timeLeft(invite.expiresAt, now)}`;
  if (invite.status === "accepted") return "On the way";
  if (invite.status === "declined") return "Declined";
  return "No answer";
}

/** What guests see instead of a wall of disabled controls. */
function SettingsSummary() {
  const { view } = useRoom();
  const st = view.settings;
  const host = view.players.find((p) => p.host);
  const types = (["crack", "fake"] as const).filter((t) => st[t]).map((t) => ROUND_META[t].name);
  const builtIn = usePacks();
  const packs = st.packs.map((id) => view.packNames[id] ?? builtIn.find((p) => p.id === id)?.name ?? id);
  const rows: [string, string][] =
    st.mode === "race"
      ? [
          ["Mode", MODES.race.label],
          ["Time", formatRaceLength(st.raceMs)],
          ["Packs", packs.join(", ")],
        ]
      : [
          ["Mode", MODES.classic.label],
          ["Rounds", String(st.rounds)],
          ["Round types", types.join(", ")],
          ["Speed", speedSummary(st)],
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

/** The room code, its QR code for phones nearby, the invite button and the TV screen link. */
function RoomCodeCard({ onInvite }: { onInvite: () => void }) {
  const { view } = useRoom();
  const [showQr, setShowQr] = useState(false);
  return (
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
        <Button className="flex-1" onClick={onInvite}>
          Invite friends
        </Button>
        <Button variant="secondary" onClick={() => setShowQr((s) => !s)} aria-label="Toggle QR code">
          QR
        </Button>
      </div>
      <a href={stagePath(view.code)} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
        Everyone in one room? Open the TV screen ↗
      </a>
    </Card>
  );
}

/** The host's Start button, or what everyone else is waiting for. */
function StartBar({ missing }: { missing: number }) {
  const { view, send } = useRoom();
  const isHost = view.hostId === view.me;
  const host = view.players.find((p) => p.host);
  return (
    <div className="sticky bottom-14 z-10 mt-auto pt-2">
      {isHost ? (
        <Button size="lg" className="w-full shadow-2xl" disabled={missing > 0} onClick={() => send({ type: "start" })}>
          {missing > 0 ? `Need ${missing} more ${plural(missing, "player")}` : view.settings.mode === "race" ? "Start race" : "Start game"}
        </Button>
      ) : (
        <div className="panel-sm p-4 text-center font-bold text-muted">
          Waiting for {host?.name ?? "the host"} to start{missing > 0 ? ` (needs ${missing} more)` : ""}…
        </div>
      )}
    </div>
  );
}
