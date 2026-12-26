// A game's initials: drawn at random from the playable ones, for a room's rounds, Solo and the Daily's schedule.
import { randomBelow } from "@initle/core";
import { database } from "@initle/db/d1";
import { PLAYABLE } from "./playable-initials-repo";

/**
 * A draw of playable initials. `not-ready`: none are playable yet (the index isn't imported, or its playable initials
 * aren't built), so there is no game to start; the caller says so instead of failing.
 */
export type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/**
 * `count` different playable initials in random order, each equally likely; fewer when fewer are playable. The
 * playable initials are numbered 1 to their count, so a draw is that many random numbers and reads only their rows.
 */
export async function drawInitials(db: D1Database, count: number): Promise<InitialsDraw> {
  const orm = database(db);
  const [playable] = await PLAYABLE.count(orm);
  if (!playable!.count) return { result: "not-ready" };
  const drawNumbers = drawNumbersUpTo(playable!.count, count);
  const drawn = await PLAYABLE.byDrawNumbers(orm, drawNumbers);
  const initialsByDrawNumber = new Map(drawn.map((row) => [row.draw_number, row.initials]));
  // A rebuild between the two reads may have left a number without its row.
  return { result: "drawn", initials: drawNumbers.flatMap((drawNumber) => initialsByDrawNumber.get(drawNumber) ?? []) };
}

/** `count` different random numbers from 1 to `highest`, in the order drawn; all of them when there are no more. */
function drawNumbersUpTo(highest: number, count: number): number[] {
  const drawNumbers = new Set<number>();
  while (drawNumbers.size < Math.min(count, highest)) drawNumbers.add(1 + randomBelow(highest));
  return [...drawNumbers];
}
