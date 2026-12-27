// What a player may report from a round's reveal: only their own entries of that round, so nobody can queue text
// for review under initials they weren't playing.
import { type EntryReport, EntryReportKind } from "../api";
import type { RevealedRound, RoundsRoom } from "./room";

/** The initials a player's report is about: the revealed round's, when it is of their own entry; else null. */
export function initialsOfReport(room: RoundsRoom, playerId: string, report: EntryReport): string | null {
  if (room.phase !== "reveal") return null;
  return isOwnEntry(room.round, playerId, report) ? room.round.initials : null;
}

/** "Should count" is on a text of theirs that didn't count; "Shouldn't count" on a name they were credited with. */
function isOwnEntry(round: RevealedRound, playerId: string, report: EntryReport): boolean {
  if (report.kind === EntryReportKind.SHOULD_COUNT) return (round.notCounted[playerId] ?? []).includes(report.text);
  return round.names.some((name) => name.name === report.text && name.finderIds.includes(playerId));
}
