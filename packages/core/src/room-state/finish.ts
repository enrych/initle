import type { Room } from "../types";

/** End the game: a race's points become the players' scores. */
export function finishGame(room: Room): void {
  if (room.race) for (const [id, run] of Object.entries(room.race.runs)) if (room.players[id]) room.players[id]!.score = run.points;
  room.phase = "final";
  room.deadline = null;
  room.gamesPlayed++;
}
