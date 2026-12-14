import { containsBlocked } from "./moderation";
import { PACKS } from "./packs";
import type { Item, PackId } from "./types";

const pools = new Map<string, readonly Item[]>();

/** The puzzles a race draws from, in a fixed (id) order so every player gets the same sequence. */
export function racePool(packs: PackId[], family: boolean): readonly Item[] {
  const key = packs.join(",") + family;
  let pool = pools.get(key);
  if (!pool) {
    pool = packs
      .flatMap((id) => PACKS[id]?.items ?? [])
      .filter((i) => !family || !containsBlocked(i.text))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    pools.set(key, pool);
  }
  return pool;
}
