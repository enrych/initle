import { CONFIG, SPEED_PRESETS } from "../config";
import { RACE } from "../race/rules";
import type { PackId, Room } from "../types";

/** Packs a new room starts with; they must exist in the catalogue (packs.id in D1). */
const DEFAULT_PACKS: PackId[] = ["idioms", "movies"];

export function initialRoom(code = ""): Room {
  return {
    code,
    created: false,
    hostId: null,
    settings: {
      mode: "classic",
      raceMs: RACE.DEFAULT_MS,
      packs: [...DEFAULT_PACKS],
      rounds: CONFIG.DEFAULT_ROUNDS,
      crack: true,
      fake: true,
      family: false,
      speed: "normal",
      timers: { ...SPEED_PRESETS.normal },
    },
    packNames: {},
    players: {},
    order: [],
    phase: "lobby",
    deadline: null,
    round: null,
    plan: [],
    pool: [],
    seed: 1,
    prevScores: {},
    gamesPlayed: 0,
    banned: [],
    bannedAccounts: [],
    ownerId: null,
    ownerAccountId: null,
    invites: [],
    paused: null,
    race: null,
  };
}

/**
 * A room as saved in Durable Object storage, filled in with today's defaults. A room lives across a deploy (until it
 * has been idle for IDLE_TTL_*), so a room saved by the version before may lack a field this version added.
 */
export function restoreRoom(saved: Room, code: string): Room {
  const defaults = initialRoom(code);
  return { ...defaults, ...saved, settings: { ...defaults.settings, ...saved.settings } };
}

/** End the game: a race's points become the players' scores. */
export function finishGame(room: Room): void {
  if (room.race) for (const [id, run] of Object.entries(room.race.runs)) if (room.players[id]) room.players[id]!.score = run.points;
  room.phase = "final";
  room.deadline = null;
  room.gamesPlayed++;
}
