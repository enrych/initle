import { CONFIG } from "../config";
import type { PhaseClock } from "../room-state/phase-clock";
import { stagePoints } from "../stages";
import type { Player, Room, RoundState } from "../types";

/** A point-earning vote: the voter found the real answer, or an author's fake fooled the voter. */
type VoteCredit = { playerId: string; kind: "foundReal" | "fooled" };

/** Points for a solve: the stage's points, the first solver's bonus, times the round's multiplier. */
export function solvePoints(stage: number, first: boolean, multiplier: number): number {
  return (stagePoints(stage) + (first ? CONFIG.FIRST_BONUS : 0)) * multiplier;
}

/** Score the round and show its answer. Scores from before are kept for the scoreboard's deltas. */
export function revealRound(room: Room, now: number, clock: PhaseClock): void {
  const round = room.round!;
  room.prevScores = Object.fromEntries(room.order.map((id) => [id, room.players[id]!.score]));
  const awarded = roundAwards(room, round);
  for (const id of room.order) room.players[id]!.score += awarded[id] ?? 0;
  round.awarded = awarded;
  room.phase = "reveal";
  room.deadline = clock.after(now, revealMs(round));
}

/** Points per seat for this round (0 for a skipped round), counting Fake round awards in the players' stats. */
function roundAwards(room: Room, round: RoundState): Record<string, number> {
  const awarded: Record<string, number> = Object.fromEntries(room.order.map((id) => [id, 0]));
  if (round.skipped) return awarded;
  if (round.type === "crack") for (const id of room.order) awarded[id] = crackPoints(round, id);
  if (round.type === "fake") {
    for (const credit of voteCredits(room, round)) {
      awarded[credit.playerId] = (awarded[credit.playerId] ?? 0) + creditPoints(credit) * round.multiplier;
      countCredit(room.players[credit.playerId]!, credit);
    }
  }
  return awarded;
}

/** A solve's points, or partial credit for the words locked. */
function crackPoints(round: RoundState, playerId: string): number {
  const solve = round.solves[playerId];
  if (solve) return solve.points;
  return (round.locked[playerId]?.length ?? 0) * CONFIG.LOCKED_WORD_POINTS * round.multiplier;
}

/** Credits in vote order: votes by players who left the room, or for unknown options, earn nothing. */
function voteCredits(room: Room, round: RoundState): VoteCredit[] {
  if (!round.options) return [];
  const credits: VoteCredit[] = [];
  for (const [voter, optionId] of Object.entries(round.votes)) {
    const option = round.options.find((o) => o.id === optionId);
    if (!option || !room.players[voter]) continue;
    if (option.real) credits.push({ playerId: voter, kind: "foundReal" });
    else for (const author of option.authors) if (author !== voter && room.players[author]) credits.push({ playerId: author, kind: "fooled" });
  }
  return credits;
}

const creditPoints = (credit: VoteCredit): number => (credit.kind === "foundReal" ? CONFIG.FOUND_REAL_POINTS : CONFIG.FOOLED_POINTS);

function countCredit(player: Player, credit: VoteCredit): void {
  player.stats[credit.kind]++;
}

/** A Fake round's reveal stays up longer: there are options and votes to read. */
const revealMs = (round: RoundState): number => (round.type === "fake" && !round.skipped ? CONFIG.FAKE_REVEAL_MS : CONFIG.REVEAL_MS);
