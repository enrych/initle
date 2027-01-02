import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../api/api";
import { useDeadlinePassed } from "../time/time";
import { classKindsLabel } from "./entity-class-labels";

type Props = {
  initials: string;
  /** How much of the round is left when its hint is due; null in a room game started before rounds said so. */
  shownWithMsLeft: number | null;
  /** When the round's time runs out, on the server's clock; null while it is paused. */
  deadline: number | null;
  /** How far the server's clock is ahead of this device's. */
  clockOffset: number;
  /** How many names the player has counted this round. */
  found: number;
};

/**
 * The kinds of names that fit, under the input: asked for once the round's clock reaches the hint's time with nothing
 * counted, shown when it comes, and gone for the rest of the round once something counts. A hint that can't be loaded
 * is none: the round plays on without it.
 */
export function StuckHintLine({ initials, shownWithMsLeft, deadline, clockOffset, found }: Props) {
  if (shownWithMsLeft === null || found > 0 || deadline === null) return null;
  return <DueStuckHint initials={initials} showAt={deadline - shownWithMsLeft} clockOffset={clockOffset} />;
}

function DueStuckHint({ initials, showAt, clockOffset }: { initials: string; showAt: number; clockOffset: number }) {
  const isDue = useDeadlinePassed(showAt, clockOffset);
  const entityClasses = useStuckHintClasses(initials, isDue);
  return (
    <p aria-live="polite" className="text-center text-sm font-bold text-muted">
      {entityClasses !== null && entityClasses.length > 0 && (
        <motion.span initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}>
          <span aria-hidden>💡</span> Stuck? Try {classKindsLabel(entityClasses)}.
        </motion.span>
      )}
    </p>
  );
}

/** The hint's classes under `initials`, asked for once it `isDue`; null until they come, or when they can't be loaded. */
function useStuckHintClasses(initials: string, isDue: boolean): string[] | null {
  const [loaded, setLoaded] = useState<{ initials: string; entityClasses: string[] } | null>(null);
  useEffect(() => {
    if (!isDue) return;
    let isCurrent = true;
    api
      .stuckHint(initials)
      .then((hint) => isCurrent && setLoaded({ initials, entityClasses: hint.entityClasses }))
      .catch((e: unknown) => console.warn("loading the stuck hint failed", e));
    return () => {
      isCurrent = false;
    };
  }, [initials, isDue]);
  return loaded?.initials === initials ? loaded.entityClasses : null;
}
