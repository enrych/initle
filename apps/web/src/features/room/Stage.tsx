import { CONFIG, type RoundsView, SocketRole } from "@initle/core/client";
import { motion } from "motion/react";
import { useEffect } from "react";
import { sfx } from "../../shared/effects/sound";
import { Link, useParams } from "react-router";
import { StageScreen } from "../../shared/ui/screenSize";
import { TimerRing } from "../../shared/ui/TimerRing";
import { Button, Logo, Spinner } from "../../shared/ui/ui";
import { inviteUrl } from "../../shared/share/share";
import { Board } from "../../shared/game/Board";
import { LiveCounts } from "./LiveCounts";
import { RoomAvatar } from "./Players";
import { Leaderboard } from "./Podium";
import { roundLabel } from "./round-label";
import { NobodyFound, RoundNames, RoundStandings } from "./RoundResults";
import { useFanfare } from "./screens/Final";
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
          {view.phase === "lobby" && <StageLobby view={view} url={url} host={host} />}
          {view.phase === "round" && <StageRound view={view} />}
          {view.phase === "reveal" && <StageReveal view={view} />}
          {view.phase === "final" && <StageFinal view={view} />}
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
  return <p className="text-center text-xl text-primary">Reconnecting…</p>;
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

/** A round on the big screen: the initials and how many names each player has, never the names. */
function StageRound({ view }: { view: RoundsView }) {
  const round = view.round!;
  return (
    <div className="flex w-full max-w-5xl flex-col items-center gap-12">
      <p className="font-display text-4xl text-muted">{roundLabel(round)}</p>
      <Board initials={round.initials} size="lg" />
      <LiveCounts view={view} />
    </div>
  );
}

/** A round's end on the big screen: who found what, the scores so far, and the famous names nobody found. */
function StageReveal({ view }: { view: RoundsView }) {
  const round = view.round!;
  const reveal = view.reveal!;
  useEffect(() => sfx.reveal(), []);
  return (
    <div className="grid w-full max-w-6xl grid-cols-2 gap-12">
      <div className="space-y-6">
        <p className="font-display text-4xl text-muted">{roundLabel(round)}</p>
        <Board initials={round.initials} size="md" />
        <RoundStandings view={{ ...view, reveal }} />
      </div>
      <div className="space-y-6 text-xl">
        <RoundNames view={{ ...view, reveal }} />
        <NobodyFound view={{ ...view, reveal }} />
      </div>
    </div>
  );
}

function StageFinal({ view }: { view: RoundsView }) {
  useFanfare();
  return (
    <div className="flex w-full max-w-4xl flex-col gap-10">
      <h1 className="text-center text-8xl text-shadow-hard">Game over!</h1>
      <Leaderboard view={view} />
    </div>
  );
}
