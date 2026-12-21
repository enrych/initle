import type { Item } from "../types";

/** A puzzle by id (reduce's `puzzle` option; by default the race's own `items`). */
export type PuzzleLookup = (id: string) => Item | undefined;
