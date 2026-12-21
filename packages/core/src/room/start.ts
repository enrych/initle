import { CONFIG } from "../config";
import { beginRounds } from "../classic/rounds";
import { containsBlocked } from "../moderation";
import { racePool } from "../race/rules";
import { type ActionHandler, changed, notHost, rejected } from "../room-state/action-handler";
import { type PhaseClock, phaseDeadline } from "../room-state/phase-clock";
import { connectedIds, isHost, resetPlayersForNewGame } from "../room-state/seats";
import type { Puzzle, Room } from "../types";

/**
 * The host starts a game with `items`, the server's sample of the packs' puzzles. A race freezes their ids as its
 * pool and keeps them whole; a Classic game plays them in order.
 */
export const startGame: ActionHandler<"start"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "start");
  if (room.phase !== "lobby") return rejected(prev, action.playerId, "BAD_PHASE", "Game already started.");
  if (connectedIds(room).length < CONFIG.MIN_PLAYERS)
    return rejected(prev, action.playerId, "NOT_ENOUGH_PLAYERS", `Need at least ${CONFIG.MIN_PLAYERS} players.`);
  const isRace = room.settings.mode === "race";
  const raceIds = isRace ? racePool(action.items, room.settings.family) : [];
  const classicPool = isRace ? [] : playablePuzzles(action.items, room.settings.family);
  if ((isRace ? raceIds : classicPool).length === 0) return rejected(prev, action.playerId, "NO_ITEMS", "No puzzles in the selected packs.");

  resetPlayersForNewGame(room);
  room.seed = action.seed >>> 0;
  if (action.packNames) room.packNames = { ...room.packNames, ...action.packNames };
  room.prevScores = {};
  room.round = null;
  room.paused = null;
  room.race = null;
  if (isRace) beginRace(room, action.items, raceIds, now, clock);
  else beginClassic(room, classicPool, now, clock);
  return changed(room);
};

/** The puzzles a Classic game can play: in a family game, only family-safe ones. */
function playablePuzzles(items: Puzzle[], family: boolean): Puzzle[] {
  return family ? items.filter((item) => !containsBlocked(item.text)) : [...items];
}

function beginClassic(room: Room, pool: Puzzle[], now: number, clock: PhaseClock): void {
  room.pool = pool;
  beginRounds(room, now, clock);
}

/** The race's intro; its clock starts when the intro ends (the end set here is replaced then). */
function beginRace(room: Room, items: Puzzle[], raceIds: string[], now: number, clock: PhaseClock): void {
  const ids = new Set(raceIds);
  room.pool = [];
  room.plan = [];
  room.race = {
    packs: [...room.settings.packs],
    seed: room.seed,
    endsAt: clock.after(now, CONFIG.INTRO_MS + room.settings.raceMs),
    runs: {},
    pool: raceIds,
    items: items.filter((item) => ids.has(item.id)),
  };
  room.phase = "intro";
  room.deadline = phaseDeadline(room, now, clock);
}
