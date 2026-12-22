import { Button } from "../../../shared/ui/ui";
import { useRoom } from "../room";

/** Confetti for winning a whole game or race. */
export const BIG_WIN_CONFETTI = { count: 180, originY: 0.45, spread: 1.3 };

/** After a game: the host starts the next one, everyone else waits for that. */
export function PlayAgain() {
  const { view, send } = useRoom();
  if (view.hostId !== view.me) return <p className="panel-sm p-3 text-center font-bold text-muted">Waiting for the host to start another game…</p>;
  return (
    <Button size="lg" className="w-full" onClick={() => send({ type: "again" })}>
      Play again
    </Button>
  );
}
