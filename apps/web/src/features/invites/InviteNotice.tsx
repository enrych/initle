import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { declineInvite } from "./invites";
import { onInviteMessage, usePushState, type RoomPushMessage } from "../notifications/push";
import { sfx } from "../../shared/effects/sound";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { turnOnPush } from "../notifications/NotifyPrompt";
import { roomPath } from "../../shared/routing/routes";
import { UnblockSteps } from "../notifications/UnblockSteps";
import { Button, Modal, Spinner } from "../../shared/ui/ui";

/**
 * On any page: a push that arrives while Initle is open and visible also pops up here (the system
 * notification shows too). "Ada invited you" offers Play / Decline; "Bo is in!" offers Join.
 */
export function InviteNotice() {
  const [msg, setMsg] = useState<RoomPushMessage | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(
    () =>
      onInviteMessage((m) => {
        if (location.pathname === roomPath(m.room)) return;
        sfx.stage();
        setMsg(m);
      }),
    [],
  );

  // Opening the room some other way (the notification, Home) closes the pop-up.
  useEffect(() => {
    if (msg && pathname === roomPath(msg.room)) setMsg(null);
  }, [pathname, msg]);

  const play = () => {
    if (!msg) return;
    navigate(roomPath(msg.room, msg.kind === "invite" ? msg.inviteId : null));
    setMsg(null);
  };

  return (
    <Modal open={!!msg} onClose={() => setMsg(null)} title={msg?.kind === "joined" ? "Your friend is in" : "Invite"}>
      {msg && (
        <div className="space-y-4 text-center">
          <p className="text-6xl" aria-hidden>
            {msg.kind === "joined" ? "🙌" : "🎉"}
          </p>
          <p className="font-display text-2xl">{msg.title}</p>
          <p className="font-bold text-muted">{msg.body}</p>
          <Button size="lg" className="w-full" onClick={play}>
            {msg.kind === "joined" ? "Join now" : "Play"}
          </Button>
          <div className="flex justify-center gap-6 text-sm font-extrabold text-muted">
            <button onClick={() => setMsg(null)} className="hover:text-ink">
              Later
            </button>
            {msg.kind === "invite" && (
              <button
                onClick={() => {
                  void declineInvite(msg.inviteId).catch((e) => toast(errorMessage(e, "Couldn't decline that invite. Try again."), "bad"));
                  setMsg(null);
                }}
                className="hover:text-ink"
              >
                Decline
              </button>
            )}
          </div>
          <OffNote />
        </div>
      )}
    </Modal>
  );
}

const CLOSED_TOO = "Get these even when Initle is closed";

/** Under the pop-up: this browser could get these while Initle is closed too. Nothing when it already does (or can't). */
function OffNote() {
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  if (state !== "off" && state !== "blocked") return null;
  return (
    <div className="border-t-[3px] border-outline/40 pt-3 text-sm">
      {state === "off" ? (
        <div className="flex items-center justify-between gap-3 text-left">
          <span className="font-bold text-muted">{CLOSED_TOO}</span>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0 whitespace-nowrap"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await turnOnPush();
              setBusy(false);
            }}
          >
            {busy ? <Spinner /> : "Turn on"}
          </Button>
        </div>
      ) : (
        <>
          <p className="font-bold text-muted">{CLOSED_TOO}</p>
          <UnblockSteps />
        </>
      )}
    </div>
  );
}
