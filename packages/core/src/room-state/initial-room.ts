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
