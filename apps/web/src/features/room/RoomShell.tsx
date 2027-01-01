import type { RoundsView } from "@initle/core/client";
import { useEffect, useState } from "react";
import { HowToPlaySheet } from "../../shared/game/HowToPlaySheet";
import { TimerRing } from "../../shared/ui/TimerRing";
import { loadDailySeconds } from "../daily";
import { useRoomInvite } from "./InviteSheet";
import { rememberLastRoom } from "./lastRoom";
import { roomRoles, timedPhaseMs, useRoom } from "./room";
import { HostPicker, RoomMenu } from "./RoomMenu";
import { FinalScreen } from "./screens/Final";
import { LobbyScreen } from "./screens/Lobby";
import { PausedOverlay } from "./screens/PausedOverlay";
import { GameRound } from "./screens/GameRound";

/** A seated player's room: the header, the phase's screen, and the menu's sheets. */
export function RoomShell() {
  const room = useRoom();
  const { view } = room;
  const [menu, setMenu] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [hostPicker, setHostPicker] = useState(false);
  // The room code in the header invites friends, in the lobby and mid-game (same sheet as the lobby button).
  const { invite, sheet } = useRoomInvite();
  const { inGame } = roomRoles(view);
  useRememberRoom(view.code);
  useLeaveWarning(inGame);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-4 md:max-w-4xl md:px-8">
      <RoomHeader onInvite={invite} onMenu={() => setMenu(true)} />
      {room.status !== "open" && <div className="panel-sm mt-2 bg-primary px-3 py-2 text-center text-sm font-extrabold text-outline">Connection lost. Reconnecting…</div>}

      <main className="flex flex-1 flex-col py-4 safe-bottom md:py-6">
        <PhaseScreen view={view} />
      </main>

      <RoomMenu open={menu} onClose={() => setMenu(false)} onHowTo={() => setHowTo(true)} onHostPicker={() => setHostPicker(true)} />
      <HowToPlaySheet open={howTo} onClose={() => setHowTo(false)} loadDailySeconds={loadDailySeconds} />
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

function PhaseScreen({ view }: { view: RoundsView }) {
  if (view.phase === "lobby") return <LobbyScreen />;
  if (view.phase === "final") return <FinalScreen />;
  // Keyed by the round: a new round starts its entries over; its reveal keeps them.
  return <GameRound key={view.round!.index} />;
}

/** The room code (tap to invite), the phase's clock, pause and the menu. */
function RoomHeader({ onInvite, onMenu }: { onInvite: () => void; onMenu: () => void }) {
  const { view, offset } = useRoom();
  return (
    <header className="sticky-under-notch sticky top-0 z-30 -mx-4 border-b-[3px] border-outline bg-bg/90 backdrop-blur md:-mx-8">
      <div className="flex items-center gap-2 px-4 py-2 md:px-8">
        <button
          onClick={onInvite}
          className="btn3d rounded-xl bg-cream px-3 py-1 font-display text-xl tracking-[0.2em] text-outline"
          aria-label={`Room code ${view.code}. Tap to invite friends`}
        >
          {view.code}
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          {/* A round's clock is on its play screen. */}
          {view.deadline && view.phase !== "round" && <TimerRing deadline={view.deadline} offset={offset} total={timedPhaseMs(view)} size={40} />}
          <PauseButton />
          <button onClick={onMenu} className="btn3d flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2 font-display text-xl" aria-label="Menu">
            ⋯
          </button>
        </div>
      </div>
    </header>
  );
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
