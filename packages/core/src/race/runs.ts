import type { PhaseClock } from "../room-state/phase-clock";
import { connectedIds } from "../room-state/seats";
import type { RaceRun, RaceState, Room } from "../types";
import { RACE, raceItem } from "./rules";

/** The race clock starts once the intro ends; players still connected get a run, late joiners sit this race out. */
export function startRaceClock(room: Room, at: number, clock: PhaseClock): void {
  const race = room.race!;
  room.phase = "race";
  race.endsAt = clock.after(at, room.settings.raceMs);
  for (const id of connectedIds(room)) race.runs[id] = newRun(race, 0);
  room.deadline = raceDeadline(race, clock);
}

/** The alarm fires after the grace period, so late guesses still land (the view shows endsAt). */
export function raceDeadline(race: RaceState, clock: PhaseClock): number {
  return race.endsAt + clock.length(RACE.GRACE_MS);
}

/** A run at puzzle `index` of the race's frozen pool. The run keeps the puzzle whole, so an edit can't change it mid-play. */
export function newRun(race: RaceState, index: number, last: RaceRun["last"] = null): RaceRun {
  const id = raceItem(race.pool, race.seed, index);
  // The pool is the ids of `items` (both set at the race's start), so every id is found.
  const { text, hint, pack, aliases } = race.items.find((item) => item.id === id)!;
  return { idx: index, stage: 0, locked: [], solved: 0, points: 0, guesses: 0, last, item: { text, hint, pack, aliases } };
}
