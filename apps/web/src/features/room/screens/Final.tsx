import { useEffect } from "react";
import { Link } from "react-router";
import { confetti } from "../../../shared/effects/confetti";
import { sfx } from "../../../shared/effects/sound";
import { ROUTES } from "../../../shared/routing/routes";
import { Button } from "../../../shared/ui/ui";
import { Leaderboard } from "../Podium";
import { useRoom } from "../room";

/** Confetti for the end of a whole game. */
const BIG_WIN_CONFETTI = { count: 180, originY: 0.45, spread: 1.3 };
/** The confetti waits for the podium to rise. */
const CONFETTI_DELAY_MS = 1_400;

/** The game is over: the leaderboard, then the host's Play again (back to the lobby). */
export function FinalScreen() {
  const { view } = useRoom();
  const me = view.standings?.find((standing) => standing.id === view.me);
  useFanfare();
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6">
      <div className="text-center">
        <h1 className="text-5xl text-shadow-hard">Game over!</h1>
        {me && (
          <p className="mt-1 text-muted">
            You finished #{me.rank} with {me.score} points
          </p>
        )}
      </div>
      <Leaderboard view={view} />
      <div className="mt-auto space-y-2">
        <PlayAgain />
        <Link to={ROUTES.home} className="block">
          <Button variant="ghost" className="w-full">
            Home
          </Button>
        </Link>
      </div>
    </div>
  );
}

export function useFanfare() {
  useEffect(() => {
    sfx.fanfare();
    const timer = setTimeout(() => confetti(BIG_WIN_CONFETTI), CONFETTI_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
}

/** The host takes the room back to the lobby for another game; everyone else waits for that. */
function PlayAgain() {
  const { view, send } = useRoom();
  if (view.hostId !== view.me) return <p className="panel-sm p-3 text-center font-bold text-muted">Waiting for the host to start another game…</p>;
  return (
    <Button size="lg" className="w-full" onClick={() => send({ type: "again" })}>
      Play again
    </Button>
  );
}
