// What a room does with a player's entry besides recording it: its budget, its check against the names index (within a
// time limit), and the receipt a report from the reveal is sent with. Replies are in the words Solo and the Daily use
// (core EntryResult).
import type { EntryResult, FindOutcome, IndexedName } from "@initle/core";
import { type EntryCheck, checkEntry } from "../names/entry-check";
import { type EntryPlace, type EntryReceipt, readReceipt } from "../names/entry-receipt";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { requireSigningSecret } from "../platform/signing-secret";
import { withTimeout } from "../platform/timeout";
import { MessageWindows } from "./message-windows";

/**
 * Entries and reports per player per window: one a second, 2-3x the fastest a person types names. Counted by seat, so
 * a reconnect doesn't reset it.
 */
export const PLAYER_ENTRY_LIMIT = 60;
/** Entries per room per window: a full room typing a name every two seconds each. Bounds what one room asks of D1. */
export const ROOM_ENTRY_LIMIT = 300;
export const ENTRY_WINDOW_MS = 60_000;
/** How long an entry's check may take before its typist is told to send it again. A round's end waits this long at most. */
export const ENTRY_CHECK_TIMEOUT_MS = 3_000;

export const TOO_LATE: EntryResult = { result: "too_late" };

/** The one key the room's own entry count is kept under. */
const WHOLE_ROOM = "room";
/** The feature the signing secret's check names when the Worker has none. */
const SIGNED_FEATURE = "Rooms";

/** A room's entry budgets: each seat's (PLAYER_ENTRY_LIMIT) and the whole room's (ROOM_ENTRY_LIMIT). */
export class EntryBudgets {
  private byPlayer = new MessageWindows(ENTRY_WINDOW_MS);
  private wholeRoom = new MessageWindows(ENTRY_WINDOW_MS);

  /** Counts one entry or report by `playerId` at `now`: whether it is over either budget. */
  isOver(playerId: string, now: number): boolean {
    return this.byPlayer.count(playerId, now) > PLAYER_ENTRY_LIMIT || this.wholeRoom.count(WHOLE_ROOM, now) > ROOM_ENTRY_LIMIT;
  }
}

/** The names index's check of an entry, or null when it failed or took longer than ENTRY_CHECK_TIMEOUT_MS. */
export async function checkEntryInTime(db: D1Database, initials: string, text: string, receivedAt: number): Promise<EntryCheck | null> {
  try {
    return await withTimeout(checkEntry(db, { initials, text }, receivedAt), ENTRY_CHECK_TIMEOUT_MS, "An entry's check");
  } catch (e) {
    logFailure("Checking a room entry failed", e);
    return null;
  }
}

/**
 * A name the index accepted, as the room recorded it: the engine's outcome, never worked out again here. Only a name
 * credited now carries a receipt (`signCounted`), so it can be reported once.
 */
export async function findReplyOf(outcome: FindOutcome, found: IndexedName, signCounted: () => Promise<string>): Promise<EntryResult> {
  if (outcome === "counted") return { result: "accepted", receipt: await signCounted(), ...found };
  if (outcome === "already-found") return { result: "already_found", ...found };
  return TOO_LATE;
}

/**
 * The secret that signs entries' receipts; null when the Worker has none (the check logs it): a room then takes no
 * game and no entry, failing closed as Solo does.
 */
export function roomSigningSecret(env: Pick<Env, "PROGRESS_SECRET">): string | null {
  try {
    return requireSigningSecret(env, SIGNED_FEATURE);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return null;
  }
}

/** The entry a receipt was signed for at `place`; null when it is forged, altered or from another game or initials. */
export async function readEntryReceipt(secret: string, receipt: string, place: EntryPlace): Promise<EntryReceipt | null> {
  try {
    return await readReceipt(secret, receipt, place);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return null;
  }
}
