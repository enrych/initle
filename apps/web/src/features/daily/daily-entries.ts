// What this device keeps of the Daily it plays: the entries it sent, as the play screen lists them. The server keeps
// the names found; an entry that didn't count is kept nowhere else, so a reload still lists it, with its report.
import type { FoundName } from "@initle/core/client";
import type { FoundEntry, PlayEntry } from "../../shared/play/play-session";
import { store } from "../../shared/storage/storage";

/** One Daily's entries at a time: the next day's game replaces them. */
const ENTRIES_KEY = "initle:daily:entries";

type KeptEntries = { day: number; entries: PlayEntry[] };

export function keepDailyEntries(day: number, entries: PlayEntry[]) {
  store.set(ENTRIES_KEY, { day, entries } satisfies KeptEntries);
}

/** The entries to list for the game of `day`: those this device kept, as the server's `found` (oldest first) has them. */
export function resumeDailyEntries(day: number, found: FoundName[]): PlayEntry[] {
  const kept = store.get<KeptEntries | null>(ENTRIES_KEY, null);
  return mergeFoundNames(kept?.day === day ? kept.entries : [], found);
}

/**
 * Newest first, as the play screen lists them: a name found on another device goes on top; a name this device kept
 * that the server doesn't have is dropped. Marks on entries that added nothing stay as they were.
 */
export function mergeFoundNames(kept: PlayEntry[], found: FoundName[]): PlayEntry[] {
  const foundIds = new Set(found.map((name) => name.nameId));
  const keptIds = new Set(kept.flatMap((entry) => (entry.result === "accepted" ? [entry.nameId] : [])));
  const foundElsewhere = found.filter((name) => !keptIds.has(name.nameId)).map(toFoundEntry);
  return [...foundElsewhere.reverse(), ...kept.filter((entry) => entry.result !== "accepted" || foundIds.has(entry.nameId))];
}

const toFoundEntry = (name: FoundName): FoundEntry => ({ text: name.spelling, result: "accepted", ...name });
