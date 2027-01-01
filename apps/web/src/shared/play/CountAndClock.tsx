import { plural } from "@initle/core/client";
import { TimerRing } from "../ui/TimerRing";

type Props = {
  /** How many names the player has found. */
  found: number;
  /** When the game's time runs out, on the server's clock. */
  deadline: number;
  /** How far the server's clock is ahead of this device's. */
  clockOffset: number;
  /** The game's full length, in ms. */
  durationMs: number;
};

/** A one-player game's header on the play screen: the names found so far, and the clock. */
export function CountAndClock({ found, deadline, clockOffset, durationMs }: Props) {
  return (
    <div className="flex items-center justify-between">
      <span className="rounded-lg border-2 border-outline bg-surface-2 px-2 font-display tabular-nums">
        {found} {plural(found, "name")}
      </span>
      <TimerRing deadline={deadline} offset={clockOffset} total={durationMs} />
    </div>
  );
}
