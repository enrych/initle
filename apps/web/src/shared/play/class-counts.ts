import type { NamedEntity } from "@initle/core/client";

export type ClassCount = { entityClass: string; count: number };

/** How many of `names` each entity class has, most first; a tie keeps the order the names list them in. */
export function countNamesByClass(names: readonly NamedEntity[]): ClassCount[] {
  const countsByClass = new Map<string, number>();
  for (const name of names) countsByClass.set(name.entityClass, (countsByClass.get(name.entityClass) ?? 0) + 1);
  const counts = [...countsByClass].map(([entityClass, count]) => ({ entityClass, count }));
  return counts.sort((a, b) => b.count - a.count);
}
