import type { PhaseClock } from "../room-state/phase-clock";
import type { PuzzleLookup } from "../room-state/puzzle-lookup";
import { connectedIds } from "../room-state/seats";
import type { RaceRun, RaceState, Room } from "../types";
import { RACE, raceItem } from "./rules";

/** The race clock starts once the intro ends; players still connected get a run, late joiners sit this race out. */
export function startRaceClock(room: Room, at: number, clock: PhaseClock, puzzles: PuzzleLookup): void {
  const race = room.race!;
  room.phase = "race";
  race.endsAt = clock.after(at, room.settings.raceMs);
  for (const id of connectedIds(room)) race.runs[id] = newRun(race, 0, puzzles);
  room.deadline = raceDeadline(race, clock);
}

/** The alarm fires after the grace period, so late guesses still land (the view shows endsAt). */
export function raceDeadline(race: RaceState, clock: PhaseClock): number {
  return race.endsAt + clock.length(RACE.GRACE_MS);
}

/**
 * A run at puzzle `index` of the race's frozen pool, or at the next one that still exists (a puzzle deleted mid-race
 * is skipped). The run keeps the puzzle whole, so an edit can't change it mid-play.
 */
export function newRun(race: RaceState, index: number, puzzles: PuzzleLookup, last: RaceRun["last"] = null): RaceRun {
  const { pool, seed } = race;
  for (let at = index; at < index + pool.length; at++) {
    const item = puzzles(raceItem(pool, seed, at));
    if (!item) continue;
    const { text, hint, pack, aliases } = item;
    return { idx: at, stage: 0, locked: [], solved: 0, points: 0, guesses: 0, last, item: { text, hint, pack, aliases } };
  }
  throw new Error("None of this race's puzzles exists any more.");
}
