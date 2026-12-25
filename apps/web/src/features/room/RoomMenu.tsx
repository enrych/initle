import { isRoundLive } from "@initle/core/client";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "../../shared/ui/Toasts";
import { Button, Modal } from "../../shared/ui/ui";
import { stagePath } from "../../shared/routing/routes";
import { getIdentity } from "../../shared/player/identity";
import { roomRoles, useRoom } from "./room";
import { sound } from "../../shared/effects/sound";
import { forgetLastRoom } from "./lastRoom";
import { FeedbackSheet } from "../feedback/FeedbackSheet";

type RoomMenuProps = { open: boolean; onClose: () => void; onHowTo: () => void; onSettings: () => void; onHostPicker: () => void };

/** Sound, the TV screen, how to play, settings, feedback, the host's controls and leaving. */
export function RoomMenu({ open, onClose, onHowTo, onSettings, onHostPicker }: RoomMenuProps) {
  const { view, send } = useRoom();
  const { isHost, inGame, race, canPause } = roomRoles(view);
  const [muted, setMuted] = useState(sound.muted);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const navigate = useNavigate();
  const closeMenu = (then: () => void) => () => {
    onClose();
    then();
  };

  useEffect(() => {
    const off = sound.subscribe(setMuted);
    return () => void off();
  }, []);

  const closeFeedback = () => {
    setFeedbackOpen(false);
    onClose();
  };

  return (
    <>
      <Modal open={open && !feedbackOpen} onClose={onClose} title="Menu">
        <div className="space-y-2">
          <Button variant="secondary" className="w-full" onClick={() => sound.setMuted(!muted)}>
            {muted ? "🔇 Sound off: turn on" : "🔊 Sound on: turn off"}
          </Button>
          <Button variant="secondary" className="w-full" onClick={() => window.open(stagePath(view.code), "_blank")}>
            Open stage screen (TV)
          </Button>
          <Button
            variant="secondary"
            className="w-full"
            onClick={closeMenu(onHowTo)}
          >
            How to play
          </Button>
          <Button variant="secondary" className="w-full" onClick={() => setFeedbackOpen(true)}>
            Send feedback
          </Button>
          {view.phase !== "final" && !(race && inGame) && (
            <Button variant="secondary" className="w-full" onClick={closeMenu(onSettings)}>
              {isHost ? "Game settings" : "View game settings"}
            </Button>
          )}
          {isHost && inGame && (
            <div className="space-y-2 rounded-2xl border-[3px] border-dashed border-cream/25 p-3">
              <p className="text-xs font-extrabold tracking-wide text-muted uppercase">Host controls</p>
              {canPause && (
                <Button variant="secondary" className="w-full" onClick={closeMenu(() => send({ type: view.paused ? "resume" : "pause" }))}>
                  {view.paused ? "▶ Resume game" : "⏸ Pause game"}
                </Button>
              )}
              {!race && isRoundLive(view.phase) && (
                <Button variant="secondary" className="w-full" onClick={closeMenu(() => send({ type: "skip" }))}>
                  Skip this round
                </Button>
              )}
              <Button variant="secondary" className="w-full" onClick={closeMenu(onHostPicker)}>
                Make someone else host
              </Button>
              <Button variant="danger" className="w-full" onClick={closeMenu(() => confirm("End the game now and show the final scores?") && send({ type: "end" }))}>
                End game now
              </Button>
            </div>
          )}
          {isHost && view.phase === "lobby" && (
            <Button variant="secondary" className="w-full" onClick={closeMenu(onHostPicker)}>
              Make someone else host
            </Button>
          )}
          <Button
            variant="danger"
            className="w-full"
            onClick={() => {
              if (inGame && !confirm("Leave the game? Your score is kept if you come back with the room code.")) return;
              forgetLastRoom();
              navigate("/");
            }}
          >
            Leave room
          </Button>
          <p className="pt-2 text-center text-xs text-muted">Signed in as {getIdentity().name}. Your seat is saved if you come back.</p>
        </div>
      </Modal>
      <FeedbackSheet open={open && feedbackOpen} onClose={closeFeedback} screen={{ roomCode: view.code }} />
    </>
  );
}

export function HostPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { view, send } = useRoom();
  const others = view.players.filter((p) => p.id !== view.me && p.connected);
  return (
    <Modal open={open} onClose={onClose} title="Make someone host">
      <ul className="space-y-2">
        {others.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => {
                  send({ type: "host", target: p.id });
                  onClose();
                  toast(`${p.name} is now the host`, "good");
                }}
                className="panel-sm flex w-full items-center gap-3 p-2.5 text-left font-extrabold hover:bg-surface-2"
              >
                <span className="text-2xl">{p.avatar}</span>
                {p.name}
              </button>
            </li>
          ))}
        {others.length === 0 && <p className="text-muted">Nobody else is connected right now.</p>}
      </ul>
    </Modal>
  );
}
