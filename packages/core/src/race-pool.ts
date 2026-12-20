import { containsBlocked } from "./moderation";
import type { Item } from "./types";

/** The ids a race draws from (frozen at its start): family-safe if asked, in a fixed (id) order so every player gets the same sequence. */
export function racePool(items: readonly Item[], family: boolean): string[] {
  return items
    .filter((i) => !family || !containsBlocked(i.text))
    .map((i) => i.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
