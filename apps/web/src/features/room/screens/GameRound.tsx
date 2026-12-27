import { usePlaySession } from "../../../shared/play/play-session";
import { useRoom } from "../room";
import { RevealScreen } from "./Reveal";
import { RoundScreen } from "./Round";

/**
 * One round of the game, played and then revealed. The player's entries live as long as the round: the reveal lists
 * them, with the receipts their reports are sent with.
 */
export function GameRound() {
  const { view, checkEntry } = useRoom();
  const play = usePlaySession((text) => checkEntry(text));
  return view.phase === "round" ? <RoundScreen play={play} /> : <RevealScreen entries={play.entries} />;
}
