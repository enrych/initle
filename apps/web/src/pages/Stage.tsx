import { CONFIG, type View } from "@initle/core/client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Board } from "../components/Board";
import { Avatar, PlayerStrip } from "../components/Players";
import { QR } from "../components/QR";
import { ReactionLayer } from "../components/Reactions";
import { TimerRing } from "../components/Timer";
import { StagePips } from "../components/StagePips";
import { Button, FINAL_ROUND_LABEL, Logo, ROUND_META, RoundBadge, roundOfTotal, Spinner } from "../components/ui";
import { useRoomConnection } from "../lib/room";
import { inviteUrl } from "../lib/share";
import { Awards, Podium } from "../screens/Final";
import { RaceClock, RaceIntro, RaceStandings } from "../screens/Race";
import { RevealBody } from "../screens/Reveal";
import { Standings } from "../screens/Scoreboard";
import { PausedOverlay } from "../screens/PausedOverlay";
import { viewPhaseDurationMs } from "../screens/phaseDuration";
import { RoomContext } from "../lib/room";
import { StageScreen } from "../components/screenSize";

/** How long the "cracked it" banner stays on the TV. */
const SOLVE_BANNER_MS = 2400;

/** Read-only big-screen view for a TV or laptop. Phones are the controllers. */
export function StagePage() {
  const code = (useParams().code ?? "").toUpperCase();
  const conn = useRoomConnection(code, "stage");
  const view = conn.view;

  useEffect(() => {
    document.title = `Initle · ${code}`;
  }, [code]);

  const [banner, setBanner] = useState<{ id: number; name: string; avatar: string; first: boolean } | null>(null);
  const viewRef = useRef(conn.view);
  viewRef.current = conn.view;
  useEffect(
    () =>
      conn.onEvent((e) => {
        if (e.type !== "solve") return;
        const p = viewRef.current?.players.find((x) => x.id === e.playerId);
        if (!p) return;
        const b = { id: Date.now(), name: p.name, avatar: p.avatar, first: e.first };
        setBanner(b);
        setTimeout(() => setBanner((cur) => (cur?.id === b.id ? null : cur)), SOLVE_BANNER_MS);
      }),
    [conn],
  );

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
      <main className="flex min-h-dvh items-center justify-center">
        <Spinner className="h-10 w-10" />
      </main>
    );

  const r = view.round;
  const url = inviteUrl(view.code);
  const host = location.host;

  const content = (() => {
    switch (view.phase) {
      case "lobby":
        return <StageLobby view={view} url={url} host={host} />;
      case "intro":
        if (view.race) return <RaceIntro view={view} />;
        return <StageRoundIntro round={r!} />;
      case "play":
      case "write":
        return <StageBoard view={view} round={r!} />;
      case "vote":
        return <StageVote view={view} round={r!} />;
      case "reveal":
        return view.reveal ? (
          <div className="w-full max-w-6xl">
            <RevealBody view={view} />
          </div>
        ) : null;
      case "scoreboard":
        return (
          <div className="w-full max-w-4xl">
            <h1 className="mb-8 text-center font-display text-6xl font-bold">Leaderboard</h1>
            <Standings view={view} />
          </div>
        );
      case "race":
        return (
          <div className="w-full max-w-4xl">
            <h1 className="mb-8 text-center font-display text-6xl font-bold">Race!</h1>
            <RaceStandings view={view} />
          </div>
        );
      case "final":
        if (view.race)
          return (
            <div className="w-full max-w-4xl">
              <h1 className="mb-8 text-center font-display text-7xl font-bold">Time's up!</h1>
              <RaceStandings view={view} />
            </div>
          );
        return (
          <div className="flex w-full max-w-6xl flex-col gap-12">
            <h1 className="text-center font-display text-7xl font-bold">Game over!</h1>
            <Podium view={view} />
            <Awards view={view} />
          </div>
        );
    }
  })();

  return (
    <StageScreen>
      <div className="flex min-h-dvh flex-col p-8">
        <header className="flex items-center gap-6">
          <Logo size="md" />
          {r && view.phase !== "lobby" && view.phase !== "final" && (
            <div className="flex items-center gap-4 text-2xl">
              <span className="text-muted">
                Round {r.index + 1}/{r.total}
              </span>
              <RoundBadge type={r.type} className="px-5 py-1.5 text-2xl" />
            </div>
          )}
          <div className="ml-auto flex items-center gap-6">
            {view.phase === "race" && view.race ? (
              <RaceClock view={view} offset={conn.offset} />
            ) : (
              view.deadline && <TimerRing deadline={view.deadline} offset={conn.offset} total={viewPhaseDurationMs(view)} color={r ? ROUND_META[r.type].color : undefined} size={96} />
            )}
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
        <main className="flex flex-1 items-center justify-center py-8">{content}</main>
        {conn.status !== "open" && <p className="text-center text-xl text-set">Reconnecting…</p>}
        <ReactionLayer subscribe={conn.onEvent} avatarOf={(id) => view.players.find((p) => p.id === id)?.avatar ?? ""} />
        <AnimatePresence>
          {banner && (
            <motion.div
              key={banner.id}
              initial={{ y: 120, opacity: 0, rotate: -6 }}
              animate={{ y: 0, opacity: 1, rotate: -3 }}
              exit={{ y: 120, opacity: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 20 }}
              className="pointer-events-none fixed inset-x-0 bottom-16 z-30 flex justify-center"
            >
              <div className="flex items-center gap-4 rounded-3xl border-4 border-outline bg-good px-8 py-4 font-display text-5xl text-outline shadow-[0_8px_0_var(--color-outline)]">
                <span className="text-6xl">{banner.avatar}</span>
                {banner.name} cracked it{banner.first ? " first!" : "!"}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {view.paused && (
          <RoomContext.Provider value={conn}>
            <PausedOverlay />
          </RoomContext.Provider>
        )}
      </div>
    </StageScreen>
  );
}

function StageLobby({ view, url, host }: { view: View; url: string; host: string }) {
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
            <Avatar player={p} size="xl" dim={!p.connected} />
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

function StageRoundIntro({ round }: { round: Round }) {
  return (
    <div className="flex flex-col items-center gap-8 text-center">
      <p className="font-display text-4xl text-muted">
        {roundOfTotal(round)}
      </p>
      <motion.h1 initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className={`font-display text-[10rem] leading-none font-bold uppercase ${ROUND_META[round.type].text}`}>
        {ROUND_META[round.type].label}
      </motion.h1>
      <p className="max-w-3xl text-4xl">{ROUND_META[round.type].blurb}</p>
      {round.multiplier > 1 && <p className="rounded-full bg-set px-8 py-3 font-display text-4xl font-bold text-outline">{FINAL_ROUND_LABEL}</p>}
    </div>
  );
}

function StageBoard({ view, round }: { view: View; round: Round }) {
  return (
    <div className="flex w-full flex-col items-center gap-10">
      {view.phase === "play" ? <div className="scale-150"><StagePips stage={round.stage} color={ROUND_META[round.type].color} /></div> : <h1 className="font-display text-6xl font-bold text-fake">Write a fake that fits</h1>}
      <Board tiles={round.board} type={round.type} size="lg" />
      {round.hint && <p className="rounded-full border-[3px] border-outline bg-cream font-bold text-outline shadow-[0_3px_0_var(--color-outline)] px-8 py-3 text-4xl">Clue: {round.hint}</p>}
      <p className="text-3xl text-muted">
        {round.wordCount} words · {round.pack}
      </p>
      <div className="scale-150 pt-6">
        <PlayerStrip players={view.players} me="" wordCount={view.phase === "play" ? round.wordCount : undefined} />
      </div>
    </div>
  );
}

function StageVote({ view, round }: { view: View; round: Round }) {
  return (
    <div className="flex w-full max-w-5xl flex-col items-center gap-8">
      <h1 className="font-display text-6xl font-bold">Which one is real?</h1>
      <Board tiles={round.board} type="fake" size="md" />
      <ol className="grid w-full grid-cols-2 gap-4">
        {(round.options ?? []).map((o, i) => (
          <motion.li key={o.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.15 }} className="panel p-6 text-4xl font-extrabold">
            {o.text}
          </motion.li>
        ))}
      </ol>
      <div className="scale-125">
        <PlayerStrip players={view.players} me="" />
      </div>
    </div>
  );
}

type Round = NonNullable<View["round"]>;
