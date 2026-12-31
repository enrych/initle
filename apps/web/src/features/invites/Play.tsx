import { CONFIG } from "@initle/core/client";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { FriendPicker } from "../friends";
import { NotifyPrompt } from "../notifications";
import { ROUTES, roomPath } from "../../shared/routing/routes";
import { Button, Card, Logo } from "../../shared/ui/ui";
import { startRoom } from "./invites";
import { cachedMe } from "../../shared/player/player";
import { RoomEntry } from "./RoomEntry";

/**
 * /play: every way into a live room. Create one or join by its code; or pick friends and start a room with them
 * invited (they get a push). `?with=<friend code>` comes from the friends list and ticks that friend. Guests (no
 * player profile yet) have no friends to pick, so they get the share-the-code path only.
 */
export function PlayPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preselect = params.get("with");
  const [player] = useState(() => !!cachedMe());

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom md:max-w-xl">
      <header className="flex items-center justify-between">
        <Link to={ROUTES.home} aria-label="Home">
          <Logo size="sm" />
        </Link>
        <Link to={ROUTES.friends}>
          <Button size="sm" variant="secondary">
            Friends
          </Button>
        </Link>
      </header>

      <div>
        <h1 className="font-display text-3xl text-shadow-hard">Play with friends</h1>
        <p className="text-sm font-bold text-muted">
          A live game, {CONFIG.MIN_PLAYERS} to {CONFIG.MAX_PLAYERS} players. You choose the game in the lobby.
        </p>
      </div>

      <RoomEntry />

      {player ? (
        <Card className="space-y-4">
          <div>
            <h2 className="font-display text-2xl">Pick friends to play</h2>
            <p className="text-sm font-bold text-muted">Start a room with them invited. They get a buzz.</p>
          </div>
          <FriendPicker max={CONFIG.MAX_PLAYERS - 1} initial={preselect ? [preselect] : []} confirmLabel="Start room" onConfirm={async (ids) => navigate(roomPath((await startRoom(ids)).code))} />
        </Card>
      ) : (
        <p className="text-center text-sm text-muted">
          <Link to={ROUTES.friends} className="font-extrabold text-ink underline underline-offset-4">
            Add friends
          </Link>{" "}
          to invite them straight from here.
        </p>
      )}
      {player && <NotifyPrompt />}
    </main>
  );
}
