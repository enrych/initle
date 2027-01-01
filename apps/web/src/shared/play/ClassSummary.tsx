import type { NamedEntity } from "@initle/core/client";
import { countNamesByClass } from "./class-counts";
import { classCountLabel } from "./entity-class-labels";

/** The most entity classes a summary lists: enough to say what a game was about, short enough for one line. */
const SUMMARY_CLASSES_MAX = 3;

/** What kinds of things the player named, commonest first: "4 films · 3 people · 2 cities". Nothing when none. */
export function ClassSummary({ names }: { names: readonly NamedEntity[] }) {
  const counts = countNamesByClass(names).slice(0, SUMMARY_CLASSES_MAX);
  if (counts.length === 0) return null;
  return (
    <section aria-label="What you named" className="text-center font-display text-lg text-muted">
      {counts.map(({ entityClass, count }) => classCountLabel(entityClass, count)).join(" · ")}
    </section>
  );
}
