import { CONFIG } from "@initle/core/client";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { errorMessage } from "../../shared/ui/errorMessage";
import { FriendPicker } from "../friends/FriendPicker";
import { NotifyPrompt } from "../notifications/NotifyPrompt";
import { roomPath } from "../../shared/routing/routes";
import { toast } from "../../shared/ui/Toasts";
import { Button, Card, Logo, Spinner } from "../../shared/ui/ui";
import { api } from "../../shared/api/api";
import { startRoom } from "./invites";
import { cachedMe } from "../../shared/player/player";

/**
 * /play: pick friends and start a room with them invited (they get a push). `?with=<friend code>` comes
 * from the friends list and ticks that friend. Guests (no player profile yet) have no friends to pick,
 * so they get the share-the-code path only.
 */
export function PlayPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preselect = params.get("with");
  const [player] = useState(() => !!cachedMe());
  const [busy, setBusy] = useState(false);

  const openHostedRoom = (code: string) => navigate(roomPath(code));

  const plainRoom = async () => {
    setBusy(true);
    try {
      openHostedRoom((await api.createRoom()).code);
    } catch (e) {
      toast(errorMessage(e), "bad");
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
      <header className="flex items-center justify-between">
        <Link to="/" aria-label="Home">
          <Logo size="sm" />
        </Link>
        <Link to="/friends">
          <Button size="sm" variant="secondary">
            Friends
          </Button>
        </Link>
      </header>

      {player && (
        <Card className="space-y-4">
          <div>
            <h1 className="font-display text-3xl">Play with friends</h1>
            <p className="text-sm font-bold text-muted">Pick who to invite. They get a buzz; you choose the game in the lobby.</p>
          </div>
          <FriendPicker max={CONFIG.MAX_PLAYERS - 1} initial={preselect ? [preselect] : []} confirmLabel="Start room" onConfirm={async (ids) => openHostedRoom((await startRoom(ids)).code)} />
        </Card>
      )}
      {player && <NotifyPrompt />}

      <Card className="space-y-3">
        <h2 className="font-display text-2xl">{player ? "Anyone else" : "Play with friends"}</h2>
        <p className="text-sm font-bold text-muted">Start a room and share its code. Anyone with the code can join, friends list or not.</p>
        <Button variant={player ? "secondary" : "primary"} className="w-full" onClick={plainRoom} disabled={busy}>
          {busy ? <Spinner /> : "Create a room"}
        </Button>
        {!player && (
          <p className="text-sm text-muted">
            <Link to="/friends" className="font-extrabold text-ink underline underline-offset-4">
              Add friends
            </Link>{" "}
            to invite them straight from here.
          </p>
        )}
      </Card>
    </main>
  );
}
