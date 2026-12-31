import type { NamedEntity } from "@initle/core/client";
import { classCountLabel } from "./entity-class-labels";

/** The most entity classes a summary lists: enough to say what a game was about, short enough for one line. */
const SUMMARY_CLASSES_MAX = 3;

type ClassCount = { entityClass: string; count: number };

/** What kinds of things the player named, commonest first: "4 films · 3 people · 2 cities". Nothing when none. */
export function ClassSummary({ names }: { names: readonly NamedEntity[] }) {
  const counts = findTopClassCounts(names);
  if (counts.length === 0) return null;
  return (
    <section aria-label="What you named" className="text-center font-display text-lg text-muted">
      {counts.map(({ entityClass, count }) => classCountLabel(entityClass, count)).join(" · ")}
    </section>
  );
}

/** The classes of `names` by how many each has, most first; a tie keeps the order the names list them in. */
function findTopClassCounts(names: readonly NamedEntity[]): ClassCount[] {
  const countsByClass = new Map<string, number>();
  for (const name of names) countsByClass.set(name.entityClass, (countsByClass.get(name.entityClass) ?? 0) + 1);
  const counts = [...countsByClass].map(([entityClass, count]) => ({ entityClass, count }));
  return counts.sort((a, b) => b.count - a.count).slice(0, SUMMARY_CLASSES_MAX);
}
