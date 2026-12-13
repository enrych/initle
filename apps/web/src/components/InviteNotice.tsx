import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { declineInvite } from "../lib/invites";
import { onInviteMessage, type PushMessage } from "../lib/push";
import { sfx } from "../lib/sound";
import { Button, Modal } from "./ui";

/**
 * On any page: a push that arrives while Initle is open and visible also pops up here (the system
 * notification shows too). "Ada invited you" offers Play / Decline; "Bo is in!" offers Join.
 */
export function InviteNotice() {
  const [msg, setMsg] = useState<PushMessage | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(
    () =>
      onInviteMessage((m) => {
        if (location.pathname === `/r/${m.room}`) return; // already there
        sfx.stage();
        setMsg(m);
      }),
    [],
  );

  // Opening the room some other way (the notification, Home) closes the pop-up.
  useEffect(() => {
    if (msg && pathname === `/r/${msg.room}`) setMsg(null);
  }, [pathname, msg]);

  const play = () => {
    if (!msg) return;
    navigate(msg.kind === "invite" ? `/r/${msg.room}?invite=${msg.inviteId}` : `/r/${msg.room}`);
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
                  void declineInvite(msg.inviteId).catch(() => {});
                  setMsg(null);
                }}
                className="hover:text-ink"
              >
                Decline
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
