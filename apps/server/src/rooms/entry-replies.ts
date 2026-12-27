// What a typist is told of an entry, in the words Solo and the Daily use (core EntryResult).
import type { EntryResult, FindOutcome, IndexedName } from "@initle/core";

export const TOO_LATE: EntryResult = { result: "too_late" };

/**
 * A name the index accepted, as the room recorded it: the engine's outcome, never worked out again here. Only a name
 * credited now carries a receipt (`signCounted`), so it can be reported once.
 */
export async function findReplyOf(outcome: FindOutcome, found: IndexedName, signCounted: () => Promise<string>): Promise<EntryResult> {
  if (outcome === "counted") return { result: "accepted", receipt: await signCounted(), ...found };
  if (outcome === "already-found") return { result: "already_found", ...found };
  return TOO_LATE;
}
