import type { FaceoffSummary } from "@initle/core/client";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { faceoffs, minutes, myTurn } from "../lib/faceoff";
import { connectHub, useHub } from "../lib/hub";
import { sfx } from "../lib/sound";
import { cachedMe } from "../lib/social";
import { store } from "../lib/storage";
import { toast } from "./Toasts";
import { Button, Modal, Spinner } from "./ui";

const SEEN_KEY = "initle:faceoff-seen";

/**
 * On any page: a friend's challenge pops up. Live ones arrive over the hub; ones sent while this player
 * was away show once, the next time Initle opens.
 */
export function ChallengeInvite() {
  const [invite, setInvite] = useState<FaceoffSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const show = (f: FaceoffSummary) => {
    const seen = store.get<string[]>(SEEN_KEY, []);
    store.set(SEEN_KEY, [...seen.filter((x) => x !== f.id), f.id].slice(-50));
    if (location.pathname === `/faceoff/${f.id}`) return;
    setInvite(f);
  };

  useEffect(() => {
    connectHub();
    const me = cachedMe();
    if (!me) return;
    faceoffs
      .list()
      .then((list) => {
        const seen = new Set(store.get<string[]>(SEEN_KEY, []));
        const waiting = list.find((f) => f.opponent.id === me.id && myTurn(f, me.id) && !seen.has(f.id));
        if (waiting) show(waiting);
      })
      .catch(() => {});
  }, []);

  useHub((m) => {
    if (m.type === "invite") {
      sfx.stage();
      show(m.faceoff);
    }
  });

  // Opening the face-off some other way closes the pop-up.
  useEffect(() => {
    if (invite && pathname === `/faceoff/${invite.id}`) setInvite(null);
  }, [pathname, invite]);

  const accept = async () => {
    if (!invite) return;
    setBusy(true);
    try {
      await faceoffs.play(invite.id);
      navigate(`/faceoff/${invite.id}`);
      setInvite(null);
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const f = invite;
  return (
    <Modal open={!!f} onClose={() => setInvite(null)} title="Face-off!">
      {f && (
        <div className="space-y-4 text-center">
          <div className="text-6xl">{f.challenger.avatar}</div>
          <p className="font-display text-2xl">{f.challenger.name} challenged you</p>
          <p className="font-bold text-muted">
            {minutes(f.durationMs)} · {f.packNames.join(", ")}
          </p>
          <Button size="lg" className="w-full" onClick={accept} disabled={busy}>
            {busy ? <Spinner /> : "Accept & play"}
          </Button>
          <div className="flex justify-center gap-6 text-sm font-extrabold text-muted">
            <button onClick={() => setInvite(null)} className="hover:text-ink">
              Later
            </button>
            <button
              onClick={async () => {
                await faceoffs.decline(f.id).catch(() => {});
                setInvite(null);
              }}
              className="hover:text-ink"
            >
              Decline
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
