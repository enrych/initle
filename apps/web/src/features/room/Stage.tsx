import { CONFIG, type RoundsView, SocketRole } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { StageScreen } from "../../shared/ui/screenSize";
import { TimerRing } from "../../shared/ui/TimerRing";
import { Button, Logo, Spinner } from "../../shared/ui/ui";
import { inviteUrl } from "../../shared/share/share";
import { RoomAvatar } from "./Players";
import { QR } from "./QR";
import { RoomContext, timedPhaseMs, useRoomConnection } from "./room";
import { PausedOverlay } from "./screens/PausedOverlay";

/** Read-only big-screen view for a TV or laptop. Phones are the controllers. */
export function StagePage() {
  const code = (useParams().code ?? "").toUpperCase();
  const conn = useRoomConnection(code, SocketRole.STAGE);
  const view = conn.view;

  useEffect(() => {
    document.title = `Initle · ${code}`;
  }, [code]);

  if (conn.status === "not-found")
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4">
        <h1 className="font-display text-4xl font-bold">No room called {code}</h1>
        <Link to="/">
          <Button>Home</Button>
        </Link>
      </main>
    );
  if (!view)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-6">
        <Spinner className="h-10 w-10" />
        {conn.status === "reconnecting" && <Reconnecting />}
      </main>
    );

  const url = inviteUrl(view.code);
  const host = location.host;

  return (
    <StageScreen>
      <div className="flex min-h-dvh flex-col p-8">
        <header className="flex items-center gap-6">
          <Logo size="md" />
          <div className="ml-auto flex items-center gap-6">
            {view.deadline && <TimerRing deadline={view.deadline} offset={conn.offset} total={timedPhaseMs(view)} size={96} />}
            {view.phase !== "lobby" && (
              <div className="panel-sm flex items-center gap-3 p-2 pr-4">
                <QR value={url} size={72} className="rounded-lg" />
                <div className="text-lg leading-tight text-muted">
                  {host}
                  <div className="font-display text-3xl font-bold tracking-widest text-ink">{view.code}</div>
                </div>
              </div>
            )}
          </div>
        </header>
        <main className="flex flex-1 items-center justify-center py-8">
          {/* TODO(#193): the round, its reveal and the leaderboard on the big screen. */}
          {view.phase === "lobby" ? <StageLobby view={view} url={url} host={host} /> : <p className="text-3xl text-muted">The game's screens are coming soon.</p>}
        </main>
        {conn.status !== "open" && <Reconnecting />}
        {view.paused && (
          <RoomContext.Provider value={conn}>
            <PausedOverlay />
          </RoomContext.Provider>
        )}
      </div>
    </StageScreen>
  );
}

function Reconnecting() {
  return <p className="text-center text-xl text-set">Reconnecting…</p>;
}

function StageLobby({ view, url, host }: { view: RoundsView; url: string; host: string }) {
  return (
    <div className="flex flex-col items-center gap-10">
      <div className="flex items-center gap-12">
        <QR value={url} size={280} />
        <div>
          <p className="text-3xl text-muted">Join on your phone at</p>
          <p className="font-display text-5xl font-bold">{host}</p>
          <p className="mt-6 text-3xl text-muted">with code</p>
          <p className="font-display text-9xl font-bold tracking-[0.2em]">{view.code}</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-6">
        {view.players.map((p) => (
          <motion.div key={p.id} initial={{ scale: 0 }} animate={{ scale: 1 }} className="flex flex-col items-center gap-2">
            <RoomAvatar player={p} size="xl" dim={!p.connected} />
            <span className="text-2xl font-semibold">{p.name}</span>
          </motion.div>
        ))}
      </div>
      <p className="text-2xl text-muted">
        {view.players.length === 0
          ? "The first phone to join becomes the host."
          : view.players.length < CONFIG.MIN_PLAYERS
            ? `Waiting for at least ${CONFIG.MIN_PLAYERS} players…`
            : `Waiting for ${view.players.find((p) => p.host)?.name ?? "the host"} to start…`}
      </p>
    </div>
  );
}
