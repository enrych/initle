import { ROUND_META, roundOfTotal } from "../../../shared/ui/ui";
import { useRoom } from "../room";

/** Screen readers hear each phase change. */
export function PhaseAnnouncer() {
  const { view } = useRoom();
  const r = view.round;
  const message = (() => {
    switch (view.phase) {
      case "lobby":
        return "In the lobby.";
      case "intro":
        return view.race ? "Race starting." : r ? `${roundOfTotal(r)}: ${ROUND_META[r.type].label}.` : "";
      case "play":
        return r ? `${r.stage === 0 ? "Initials only." : `Hint ${r.stage}.`}${r.hint ? ` Clue: ${r.hint}` : ""}` : "";
      case "write":
        return "Write a fake answer that fits the initials.";
      case "vote":
        return "Vote for the real answer.";
      case "reveal":
        return view.reveal ? `The answer was ${view.reveal.answer}.` : "";
      case "scoreboard":
        return "Leaderboard.";
      case "race":
        return "Race on. Solve as many as you can.";
      case "final":
        return "Game over.";
    }
  })();
  return (
    <div className="sr-only" aria-live="polite" role="status">
      {message}
    </div>
  );
}
