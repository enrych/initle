import { CONFIG, type LettersRange, ROUND_COUNT, SECOND_MS, type ViewInvite, clampLetters, isSameLetters } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { BuzzNote, useRoomInvite } from "../InviteSheet";
import { isInviteLive, liveInvites } from "../liveInvites";
import { useNow } from "../../../shared/time/time";
import { stagePath } from "../../../shared/routing/routes";
import { RoomAvatar } from "../Players";
import { QR } from "../QR";
import { Button, Card, Segmented } from "../../../shared/ui/ui";
import { ROUND_LENGTH_BY_SECONDS } from "../../../shared/game/round-lengths";
import { LettersPicker } from "../../../shared/game/LettersPicker";
import { saveLastLetters, startingLetters, useOfferedLetters } from "../../../shared/game/letters";
import { cn } from "../../../shared/ui/cn";
import { timeLeft } from "../../invites";
import { useRoom } from "../room";
import { inviteUrl } from "../../../shared/share/share";
import { sfx } from "../../../shared/effects/sound";
import { HowToPlayGuide } from "../../../shared/game/HowToPlayGuide";
import { useFirstGameGuide } from "../../../shared/game/first-game-guide";
import { loadDailySeconds } from "../../daily";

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
  const guide = useFirstGameGuide();

  useEffect(() => {
    if (view.players.length > prevCount.current) sfx.join();
    prevCount.current = view.players.length;
  }, [view.players.length]);

  return (
    <div className="flex flex-1 flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-6">
      <div className="flex flex-col gap-4">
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
                <RoomAvatar player={p} dim={!p.connected} />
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
                <RoomAvatar player={i} dim />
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
      </div>

      <div className="flex flex-1 flex-col gap-4">
        <GameSettings />
        <p className="px-1 text-center text-sm font-bold text-muted">Rarer finds score more: the fewer players find a name, the more it scores.</p>
        <StartGame missing={missing} />
      </div>

      {sheet}
      <HowToPlayGuide open={guide.isOpen} onClose={guide.close} loadDailySeconds={loadDailySeconds} />
    </div>
  );
}

const ROUND_COUNTS = Array.from({ length: ROUND_COUNT.MAX - ROUND_COUNT.MIN + 1 }, (_, i) => ROUND_COUNT.MIN + i);

/** How many rounds, how long each runs, and how many letters the initials have: the host picks, everyone sees. */
function GameSettings() {
  const { view, send } = useRoom();
  const isHost = view.hostId === view.me;
  const offered = useOfferedLetters();
  useHostsLastLetters(isHost, offered);
  const pickLetters = (letters: LettersRange) => {
    saveLastLetters(letters);
    send({ type: "settings", letters });
  };
  return (
    <Card className="space-y-3">
      <section>
        <h2 className="mb-2 font-display text-xl">Rounds</h2>
        <Segmented label="Rounds" value={view.settings.roundCount} options={ROUND_COUNTS} onChange={(roundCount) => send({ type: "settings", roundCount })} disabled={!isHost} />
      </section>
      <section>
        <h2 className="mb-2 font-display text-xl">Seconds per round</h2>
        <Segmented
          label="Seconds per round"
          value={view.settings.roundMs / SECOND_MS}
          options={[...ROUND_LENGTH_BY_SECONDS.keys()]}
          onChange={(seconds) => send({ type: "settings", roundMs: ROUND_LENGTH_BY_SECONDS.get(seconds)! })}
          disabled={!isHost}
        />
      </section>
      {offered && (
        <section>
          <h2 className="mb-2 font-display text-xl">Letters</h2>
          {/* A room's letters may take lengths no playable initials have (its default takes every one): the picker shows the ones that do. */}
          <LettersPicker letters={clampLetters(view.settings.letters, offered)} offered={offered} onChange={pickLetters} disabled={!isHost} />
        </section>
      )}
    </Card>
  );
}

/** The host's lobby starts on the letters they picked last, in Solo or another room: once, when they first host it here. */
function useHostsLastLetters(isHost: boolean, offered: LettersRange | null | undefined) {
  const { view, send } = useRoom();
  const isApplied = useRef(false);
  useEffect(() => {
    if (!isHost || !offered || isApplied.current) return;
    isApplied.current = true;
    const letters = startingLetters(offered);
    if (!isSameLetters(letters, clampLetters(view.settings.letters, offered))) send({ type: "settings", letters });
  }, [isHost, offered]);
}

/** The host's Start, once enough players are here; everyone else waits for it. */
function StartGame({ missing }: { missing: number }) {
  const { view, send } = useRoom();
  if (view.hostId !== view.me) return <p className="panel-sm mt-auto p-3 text-center font-bold text-muted">Waiting for the host to start…</p>;
  return (
    <Button size="lg" className="mt-auto w-full" disabled={missing > 0} onClick={() => send({ type: "start" })}>
      {missing > 0 ? `Waiting for ${missing} more` : "Start"}
    </Button>
  );
}

function inviteLabel(invite: ViewInvite, now: number): string {
  if (isInviteLive(invite, now)) return `Invited · ${timeLeft(invite.expiresAt, now)}`;
  if (invite.status === "accepted") return "On the way";
  if (invite.status === "declined") return "Declined";
  return "No answer";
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
