import { CONFIG } from "../config";
import { cleanText, containsBlocked } from "../moderation";
import { type ActionHandler, changed, gamePaused, notHost, notSeated, refusedTry, rejected, unchanged } from "../room-state/action-handler";
import { isRoundLive } from "../room-state/phases";
import { isHost, rateLimitMessage, takeGuessSlot } from "../room-state/seats";
import { evaluateGuess, fitsInitials } from "../text";
import type { GameEvent, Player, RoundState } from "../types";
import { endPhaseIfAllActed, isRealAnswer } from "./rounds";
import { revealRound, solvePoints } from "./scoring";

/** A guess at the Crack round's answer: locks the words it matches, and may solve it. */
export const submitGuess: ActionHandler<"guess"> = ({ prev, room, action, now, clock }) => {
  const player = room.players[action.playerId];
  if (!player) return notSeated(prev, action.playerId);
  const round = room.round;
  if (room.paused) return gamePaused(prev, player.id);
  if (room.phase !== "play" || !round || round.solves[player.id]) return unchanged(prev);
  if (!takeGuessSlot(player, now)) return rejected(prev, player.id, "RATE_LIMITED", rateLimitMessage("guesses"));

  const locked = round.locked[player.id] ?? [];
  const result = evaluateGuess(round.item.text, round.item.aliases, cleanText(action.text), locked);
  round.locked[player.id] = [...locked, ...result.newlyLocked];
  const events: GameEvent[] = [];
  let points = 0;
  if (result.solved) {
    const first = recordSolve(round, player, now);
    points = round.solves[player.id]!.points;
    events.push({ type: "solve", playerId: player.id, stage: round.stage, first });
  }
  events.push({ type: "guess-result", to: player.id, newlyLocked: result.newlyLocked.length, solved: result.solved, points });
  endPhaseIfAllActed(room, now, clock);
  return changed(room, events);
};

/** Record the player's solve and count it in their stats; true when they were the first to solve. */
function recordSolve(round: RoundState, player: Player, now: number): boolean {
  const order = Object.keys(round.solves).length;
  const first = order === 0;
  round.solves[player.id] = { stage: round.stage, order, points: solvePoints(round.stage, first, round.multiplier), at: now };
  player.stats.solves++;
  if (first) player.stats.firstSolves++;
  const took = now - round.startedAt;
  player.stats.fastest = player.stats.fastest === null ? took : Math.min(player.stats.fastest, took);
  return first;
}

/** A fake answer for the Fake round: it must fit the initials and must not be the real answer. */
export const submitFake: ActionHandler<"fake"> = ({ prev, room, action, now, clock }) => {
  const player = room.players[action.playerId];
  if (!player) return notSeated(prev, action.playerId);
  const round = room.round;
  if (room.paused) return gamePaused(prev, player.id);
  if (room.phase !== "write" || !round) return rejected(prev, player.id, "BAD_PHASE", "Writing time is over.");
  if (!takeGuessSlot(player, now)) return rejected(prev, player.id, "RATE_LIMITED", rateLimitMessage("tries"));
  const text = cleanText(action.text).slice(0, CONFIG.GUESS_MAX);
  if (!fitsInitials(round.item.text, text)) return refusedTry(room, player.id, "BAD_TEXT", "Your fake must match the initials, one word per letter.");
  if (room.settings.family && containsBlocked(text)) return refusedTry(room, player.id, "BAD_TEXT", "Family mode is on. Try different words.");
  if (isRealAnswer(round.item, text)) return refusedTry(room, player.id, "REAL_ANSWER", "That's the real answer! Write a fake.");
  round.fakes[player.id] = text;
  const events: GameEvent[] = [{ type: "accepted", to: player.id, what: "fake" }];
  endPhaseIfAllActed(room, now, clock);
  return changed(room, events);
};

/** A vote for the option the player thinks is real: never a hidden one, never their own fake. */
export const castVote: ActionHandler<"vote"> = ({ prev, room, action, now, clock }) => {
  const player = room.players[action.playerId];
  if (!player) return notSeated(prev, action.playerId);
  const round = room.round;
  if (room.paused) return gamePaused(prev, player.id);
  if (room.phase !== "vote" || !round?.options) return rejected(prev, player.id, "BAD_PHASE", "Voting is over.");
  const option = round.options.find((o) => o.id === action.option);
  if (!option) return rejected(prev, player.id, "BAD_MESSAGE", "Unknown answer.");
  if (option.hidden) return rejected(prev, player.id, "BAD_MESSAGE", "That answer was hidden by the host.");
  if (option.authors.includes(player.id)) return rejected(prev, player.id, "BAD_MESSAGE", "You can't vote for your own fake.");
  round.votes[player.id] = option.id;
  const events: GameEvent[] = [{ type: "accepted", to: player.id, what: "vote" }];
  endPhaseIfAllActed(room, now, clock);
  return changed(room, events);
};

/**
 * The host hides an option from the vote, dropping its votes. Any option can be hidden, the real one too (it then
 * just leaves the vote), so the host can't learn which answer is real by trying.
 */
export const hideOption: ActionHandler<"hide"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "hide answers");
  const round = room.round;
  if (!round || room.phase !== "vote" || !round.options) return unchanged(prev);
  const option = round.options.find((o) => o.id === action.target && !o.hidden);
  if (!option) return unchanged(prev);
  option.hidden = true;
  for (const [voter, choice] of Object.entries(round.votes)) if (choice === option.id) delete round.votes[voter];
  if (round.options.every((o) => o.hidden)) revealRound(room, now, clock);
  else endPhaseIfAllActed(room, now, clock);
  return changed(room);
};

/** The host skips the round: no points, straight to its answer. */
export const skipRound: ActionHandler<"skip"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "skip");
  if (room.race && room.phase !== "final") return rejected(prev, action.playerId, "BAD_PHASE", "Players skip puzzles themselves in a race.");
  const round = room.round;
  if (!round || !isRoundLive(room.phase)) return unchanged(prev);
  round.skipped = true;
  room.paused = null;
  revealRound(room, now, clock);
  return changed(room);
};
