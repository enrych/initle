import { CONFIG } from "../config";
import { cleanText } from "../moderation";
import { type ActionHandler, changed, gamePaused, notSeated, rejected, unchanged } from "../room-state/action-handler";
import { rateLimitMessage, takeGuessSlot } from "../room-state/seats";
import { evaluateGuess, type GuessResult } from "../text";
import type { GameEvent, Player, RaceRun } from "../types";
import { racePoints } from "./rules";
import { newRun, raceDeadline } from "./runs";

/** One move on the player's current race puzzle: a guess, a reveal (next stage) or a skip. */
export const playRaceTurn: ActionHandler<"race"> = ({ prev, room, action, now, clock, puzzles }) => {
  const player = room.players[action.playerId];
  if (!player) return notSeated(prev, action.playerId);
  const race = room.race;
  if (room.phase !== "race" || !race) return rejected(prev, player.id, "BAD_PHASE", "No race is running.");
  if (room.paused) return gamePaused(prev, player.id);
  const run = race.runs[player.id];
  if (!run) return rejected(prev, player.id, "BAD_PHASE", "You're sitting this race out. You'll play the next one.");
  if (now > raceDeadline(race, clock)) return rejected(prev, player.id, "BAD_PHASE", "Time's up!");
  // A double tap or a stale tab: nothing to do.
  if (action.index !== run.idx) return unchanged(prev);

  const passing = action.skip || action.reveal;
  const guess = passing ? "" : cleanText(action.guess ?? "");
  if (!passing && !guess) return rejected(prev, player.id, "BAD_MESSAGE", "Type a guess.");
  if (guess && !countGuess(player, run, now)) return rejected(prev, player.id, "RATE_LIMITED", rateLimitMessage("guesses"));

  const result: GuessResult = guess ? evaluateGuess(run.item.text, run.item.aliases ?? [], guess, run.locked) : { newlyLocked: [], solved: false };
  const ended = endedPuzzle(run, result, action.skip === true);
  if (ended) race.runs[player.id] = { ...newRun(race, run.idx + 1, puzzles, ended), solved: run.solved, points: run.points, guesses: run.guesses };
  else showNextStage(run, result);

  const events = turnEvents(player.id, run, result, ended, guess);
  return changed(room, events);
};

function countGuess(player: Player, run: RaceRun, now: number): boolean {
  if (!takeGuessSlot(player, now)) return false;
  run.guesses++;
  return true;
}

/** The puzzle this turn ended (solved, skipped, or failed at the last stage), with the solve counted; null if it goes on. */
function endedPuzzle(run: RaceRun, result: GuessResult, skipped: boolean): RaceRun["last"] {
  if (result.solved) {
    const points = racePoints(run.stage);
    run.solved++;
    run.points += points;
    return { answer: run.item.text, solved: true, points };
  }
  if (skipped || run.stage >= CONFIG.STAGES - 1) return { answer: run.item.text, solved: false, points: 0 };
  return null;
}

/** As in Solo: a wrong guess also shows the next stage. */
function showNextStage(run: RaceRun, result: GuessResult): void {
  run.stage++;
  run.locked = [...run.locked, ...result.newlyLocked];
}

function turnEvents(playerId: string, run: RaceRun, result: GuessResult, ended: RaceRun["last"], guess: string): GameEvent[] {
  const events: GameEvent[] = [];
  if (result.solved) events.push({ type: "solve", playerId, stage: run.stage, first: false });
  if (guess) events.push({ type: "guess-result", to: playerId, newlyLocked: result.newlyLocked.length, solved: result.solved, points: ended?.points ?? 0 });
  return events;
}
