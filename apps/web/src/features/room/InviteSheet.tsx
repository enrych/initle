import { CONFIG } from "@initle/core/client";
import { useState } from "react";
import { inviteToRoom } from "../invites/invites";
import { useRoom } from "./room";
import { inviteUrl, shareOrCopy } from "../../shared/share/share";
import { cachedMe } from "../../shared/player/player";
import { FriendPicker } from "../friends/FriendPicker";
import { liveInvites } from "./liveInvites";
import { NotifyPrompt } from "../notifications/NotifyPrompt";
import { toast } from "../../shared/ui/Toasts";
import { Avatar } from "./Players";
import { plural } from "../../shared/ui/plural";
import { Button, Modal } from "../../shared/ui/ui";

/**
 * "Invite friends" for a room, in the lobby or mid-game (they play from the next round). Players with a
 * profile get a sheet: their friends (minus who's here or invited, capped at 10 with open invites), then
 * the share link. Guests just share the link. Render `sheet` once; call `invite` from any button.
 */
export function useRoomInvite(): { invite: () => void; share: () => void; sheet: React.ReactNode } {
  const { view } = useRoom();
  const [open, setOpen] = useState(false);
  const [player] = useState(() => !!cachedMe());

  const share = async () => {
    const res = await shareOrCopy({ title: "Join my Initle room", text: `Join my Initle game! Code ${view.code}`, url: inviteUrl(view.code) });
    if (res === "copied") toast("Invite link copied", "good");
  };

  const sheet = player ? <InviteSheet open={open} onClose={() => setOpen(false)} share={share} /> : null;
  return { invite: () => (player ? setOpen(true) : void share()), share: () => void share(), sheet };
}

/**
 * Under an open invite, for the player who sent it (the view leaves `notified` out for everyone else): whether the friend got a push (the server decides: they have notifications on and
 * weren't buzzed by the same inviter in the last 10 minutes). If not, nudge toward the link.
 */
export function BuzzNote({ notified, share }: { notified: boolean; share: () => void }) {
  if (notified) return <div className="text-xs font-bold text-good">Notified ✓</div>;
  return (
    // Two lines, no dash: it has to fit half a phone's width in the lobby.
    <div className="text-xs text-muted">
      <div>Won't get a buzz</div>
      <button onClick={share} className="whitespace-nowrap font-bold text-ink underline underline-offset-2">
        Share the link too
      </button>
    </div>
  );
}

function InviteSheet({ open, onClose, share }: { open: boolean; onClose: () => void; share: () => void }) {
  const { view, offset } = useRoom();
  const live = liveInvites(view, Date.now() + offset);

  const inviteFriends = async (ids: string[]) => {
    const { invited } = await inviteToRoom(view.code, ids);
    toast(invited.length ? `Invited ${invited.length} ${plural(invited.length, "friend")}` : "They're already invited", invited.length ? "good" : "info");
    onClose();
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title="Invite friends">
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="font-display text-xl">Friends</h3>
            {view.phase !== "lobby" && <p className="text-sm font-bold text-muted">{view.race ? "They'll play the next race." : "They'll join in from the next round."}</p>}
            <FriendPicker
              exclude={[...view.players.map((p) => p.friendId), ...live.map((i) => i.friendId)].filter((x): x is string => !!x)}
              max={CONFIG.MAX_PLAYERS - view.players.length - live.length}
              confirmLabel="Invite"
              onConfirm={inviteFriends}
            />
          </section>
          {live.length > 0 && (
            <section className="space-y-2">
              <h3 className="font-display text-xl">Invited</h3>
              <ul className="space-y-2">
                {live.map((i) => (
                  <li key={i.id} className="flex items-center gap-2">
                    <Avatar player={i} dim />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{i.name}</div>
                      {i.notified !== undefined && <BuzzNote notified={i.notified} share={share} />}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="space-y-2">
            <h3 className="font-display text-xl">Anyone else</h3>
            <p className="text-sm text-muted">Anyone with the code can join: {view.code}</p>
            <Button variant="secondary" className="w-full" onClick={share}>
              Share link
            </Button>
          </section>
        </div>
      </Modal>
      {/* May ask for notifications (see useNotifyPrompt) when this player invites friends. Outside the sheet: a modal in a modal misplaces. */}
      {open && <NotifyPrompt />}
    </>
  );
}
