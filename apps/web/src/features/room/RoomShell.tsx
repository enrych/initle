import type { View } from "@initle/core/client";
import { useEffect, useRef, useState } from "react";
import { ReactionBar, ReactionLayer } from "./Reactions";
import { TimerRing, viewPhaseDurationMs } from "./Timer";
import { toast } from "../../shared/ui/Toasts";
import { Modal, NO_ROUND_ACCENT, ROUND_META, RoundBadge, roundOfTotal } from "../../shared/ui/ui";
import { HowToPlay } from "../../shared/game/HowToPlay";
import { useRoomInvite } from "./InviteSheet";
import { GameSettings } from "./GameSettings";
import { roomRoles, useRoom } from "./room";
import { FinalScreen } from "./screens/Final";
import { IntroScreen } from "./screens/Intro";
import { LobbyScreen } from "./screens/Lobby";
import { PausedOverlay } from "./screens/PausedOverlay";
import { PhaseAnnouncer } from "./screens/PhaseAnnouncer";
import { PlayScreen } from "./screens/Play";
import { RaceClock, RaceIntro, RaceResults, RaceScreen } from "./screens/Race";
import { RevealScreen } from "./screens/Reveal";
import { ScoreboardScreen } from "./screens/Scoreboard";
import { VoteScreen, WriteScreen } from "./screens/Fake";
import { rememberLastRoom } from "./lastRoom";
import { HostPicker, RoomMenu } from "./RoomMenu";

/** Phases where the host's Next skips the wait. In a race nothing skips: it runs on one clock. */
const SKIPPABLE_PHASES = ["intro", "reveal", "scoreboard"];
/** With no timer, the host also ends writing and voting. */
const HOST_PACED_PHASES = ["write", "vote"];
const REACTION_PHASES = ["reveal", "scoreboard", "final", "lobby"];

/** A seated player's room: the header, the phase's screen, reactions, and the menu's sheets. */
export function RoomShell() {
  const room = useRoom();
  const { view, send } = room;
  const [menu, setMenu] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hostPicker, setHostPicker] = useState(false);
  // The room code in the header invites friends, in the lobby and mid-game (same sheet as the lobby button).
  const { invite, sheet } = useRoomInvite();
  const { isHost, inGame } = roomRoles(view);
  useRememberRoom(view.code);
  useLeaveWarning(inGame);
  useJoinedMidGameToast(view, inGame);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-4">
      <RoomHeader onInvite={invite} onMenu={() => setMenu(true)} onHowTo={() => setHowTo(true)} />
      {room.status !== "open" && <div className="panel-sm mt-2 bg-set px-3 py-2 text-center text-sm font-extrabold text-outline">Connection lost. Reconnecting…</div>}

      <main className="flex flex-1 flex-col py-4">
        <PhaseScreen view={view} />
      </main>
      <PhaseAnnouncer />
      {REACTION_PHASES.includes(view.phase) && <ReactionDock />}
      <ReactionLayer subscribe={room.onEvent} avatarOf={(id) => view.players.find((p) => p.id === id)?.avatar ?? ""} />

      <RoomMenu open={menu} onClose={() => setMenu(false)} onHowTo={() => setHowTo(true)} onSettings={() => setSettingsOpen(true)} onHostPicker={() => setHostPicker(true)} />
      <Modal open={howTo} onClose={() => setHowTo(false)} title="How to play">
        <HowToPlay />
      </Modal>
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Game settings">
        <GameSettings view={view} send={send} canEdit={isHost} />
        {!isHost && <p className="mt-4 text-center text-sm font-bold text-muted">Only the host can change these.</p>}
      </Modal>
      <HostPicker open={hostPicker} onClose={() => setHostPicker(false)} />
      {sheet}
      {view.paused && <PausedOverlay />}
    </div>
  );
}

function useRememberRoom(code: string) {
  useEffect(() => {
    rememberLastRoom(code);
  }, [code]);
}

/** Closing the tab or hitting back mid-game asks first (the seat is kept either way). */
function useLeaveWarning(inGame: boolean) {
  useEffect(() => {
    if (!inGame) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inGame]);
}

/** Joining a game that's already running: say where we are, once. */
function useJoinedMidGameToast(view: View, inGame: boolean) {
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current) return;
    greeted.current = true;
    if (view.round && inGame) toast(`You joined in ${roundOfTotal(view.round).toLowerCase()}. Jump in!`, "info", 4000);
  }, [view.round, inGame]);
}

/** The screen for the room's phase; a race has its own intro and results. */
function PhaseScreen({ view }: { view: View }) {
  const race = !!view.race;
  switch (view.phase) {
    case "lobby":
      return <LobbyScreen />;
    case "intro":
      return race ? <RaceIntro view={view} /> : <IntroScreen />;
    case "play":
      return <PlayScreen />;
    case "write":
      return <WriteScreen />;
    case "vote":
      return <VoteScreen />;
    case "reveal":
      return <RevealScreen />;
    case "scoreboard":
      return <ScoreboardScreen />;
    case "race":
      return <RaceScreen />;
    case "final":
      return race ? <RaceResults /> : <FinalScreen />;
  }
}

/** The room code (tap to invite), the phase's clock, pause and the menu; under it, the round's bar. */
function RoomHeader({ onInvite, onMenu, onHowTo }: { onInvite: () => void; onMenu: () => void; onHowTo: () => void }) {
  const { view } = useRoom();
  const showRoundBar = view.round && view.phase !== "final" && view.phase !== "lobby";
  return (
    <header className="sticky top-0 z-30 -mx-4 border-b-[3px] border-outline bg-bg/90 backdrop-blur">
      <div className="flex items-center gap-2 px-4 py-2">
        <button
          onClick={onInvite}
          className="btn3d rounded-xl bg-cream px-3 py-1 font-display text-xl tracking-[0.2em] text-outline"
          aria-label={`Room code ${view.code}. Tap to invite friends`}
        >
          {view.code}
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          <PhaseClock />
          <PauseButton />
          <button onClick={onMenu} className="btn3d flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 font-display text-xl" aria-label="Menu">
            ⋯
          </button>
        </div>
      </div>
      {showRoundBar && <RoundBar onHowTo={onHowTo} />}
    </header>
  );
}

/** The race's clock, else the phase's timer ring (none for an untimed phase). */
function PhaseClock() {
  const { view, offset } = useRoom();
  if (view.phase === "race" && view.race) return <RaceClock view={view} offset={offset} />;
  if (!view.deadline) return null;
  const color = view.round ? ROUND_META[view.round.type].color : NO_ROUND_ACCENT;
  return <TimerRing deadline={view.deadline} offset={offset} total={viewPhaseDurationMs(view)} color={color} size={40} />;
}

function PauseButton() {
  const { view, send } = useRoom();
  if (!roomRoles(view).canPause) return null;
  return (
    <button
      onClick={() => send({ type: view.paused ? "resume" : "pause" })}
      className="btn3d flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 font-display text-lg"
      aria-label={view.paused ? "Resume game" : "Pause game"}
    >
      {view.paused ? "▶" : "⏸"}
    </button>
  );
}

/** Which round of how many, its kind and multiplier, how to play, and the host's Next. */
function RoundBar({ onHowTo }: { onHowTo: () => void }) {
  const { view, send } = useRoom();
  const r = view.round!;
  return (
    <div className="flex h-11 items-center gap-2 border-t-2 border-outline/60 bg-bg-deep/50 px-4">
      <span className="font-display text-base tabular-nums text-muted">
        Round {r.index + 1}/{r.total}
      </span>
      <RoundBadge type={r.type} />
      {r.multiplier > 1 && <span className="rounded-lg border-2 border-outline bg-set px-1.5 font-display text-sm text-outline">×{r.multiplier}</span>}
      <div className="ml-auto flex items-center gap-1.5">
        <button onClick={onHowTo} className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-outline bg-surface-2 font-display text-sm" aria-label="How to play">
          ?
        </button>
        {canSkipWait(view) && (
          <button onClick={() => send({ type: "next" })} className="btn3d flex h-8 items-center rounded-xl bg-set px-2.5 font-display text-sm text-outline" aria-label="Next: skip the wait">
            Next ▸
          </button>
        )}
      </div>
    </div>
  );
}

/** The host's Next: skips a timed wait; with no timer, it also ends writing and voting. Never in a race. */
function canSkipWait(view: View): boolean {
  const { isHost, race } = roomRoles(view);
  if (!isHost || race || view.paused) return false;
  const untimed = view.settings.speed === "untimed";
  return SKIPPABLE_PHASES.includes(view.phase) || (untimed && HOST_PACED_PHASES.includes(view.phase));
}

function ReactionDock() {
  const { send } = useRoom();
  return (
    <div className="sticky bottom-0 -mx-4 border-t-[3px] border-outline bg-bg/90 px-4 py-1 backdrop-blur safe-bottom">
      <ReactionBar onReact={(emoji) => send({ type: "react", emoji })} />
    </div>
  );
}

