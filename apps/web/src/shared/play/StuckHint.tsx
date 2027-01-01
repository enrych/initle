import type { StuckHint } from "@initle/core/client";
import { motion } from "motion/react";
import { useDeadlinePassed } from "../time/time";
import { classKindsLabel } from "./entity-class-labels";

type Props = {
  /** Null in a room game started before rounds had one. */
  hint: StuckHint | null;
  /** When the round's time runs out, on the server's clock; null while it is paused. */
  deadline: number | null;
  /** How far the server's clock is ahead of this device's. */
  clockOffset: number;
  /** How many names the player has counted this round. */
  found: number;
};

/**
 * The kinds of names that fit, under the input: shown once the round's clock reaches the hint's time with nothing
 * counted, and gone for the rest of the round once something counts.
 */
export function StuckHintLine({ hint, deadline, clockOffset, found }: Props) {
  if (hint === null || hint.entityClasses.length === 0 || found > 0 || deadline === null) return null;
  return <DueStuckHint entityClasses={hint.entityClasses} showAt={deadline - hint.shownWithMsLeft} clockOffset={clockOffset} />;
}

function DueStuckHint({ entityClasses, showAt, clockOffset }: { entityClasses: string[]; showAt: number; clockOffset: number }) {
  const isDue = useDeadlinePassed(showAt, clockOffset);
  return (
    <p aria-live="polite" className="text-center text-sm font-bold text-muted">
      {isDue && (
        <motion.span initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}>
          <span aria-hidden>💡</span> Stuck? Try {classKindsLabel(entityClasses)}.
        </motion.span>
      )}
    </p>
  );
}
