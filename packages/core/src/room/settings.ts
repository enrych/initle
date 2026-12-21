import { CONFIG, SPEED_PRESETS, clampTimers } from "../config";
import { replanRemainingRounds } from "../classic/plan";
import { containsBlocked } from "../moderation";
import { RACE } from "../race/rules";
import { type ActionHandler, type ActionOf, changed, notHost, rejected } from "../room-state/action-handler";
import { type PhaseClock, phaseTimerMs } from "../room-state/phase-clock";
import { isTimedBySetting } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import type { Room, Settings } from "../types";

type SettingsChange = ActionOf<"settings">;

/**
 * The host changes the game's settings, in the lobby or mid-game (not during a race). Mid-game, new packs come with
 * the server's pool for them, timers switched on or off apply to the current phase, and the rounds to come re-plan.
 */
export const changeSettings: ActionHandler<"settings"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "change settings");
  if (room.phase === "final") return rejected(prev, action.playerId, "BAD_PHASE", "The game is over. Play again to change settings.");
  if (room.race) return rejected(prev, action.playerId, "BAD_PHASE", "Settings are locked during a race.");
  const inGame = room.phase !== "lobby";
  const packsChange = action.packs && action.packs.length > 0;
  if (packsChange && inGame && !action.pool) return rejected(prev, action.playerId, "BAD_MESSAGE", "Packs couldn't be loaded.");
  const roundTypes = { crack: action.crack ?? room.settings.crack, fake: action.fake ?? room.settings.fake };
  if (!roundTypes.crack && !roundTypes.fake) return rejected(prev, action.playerId, "BAD_MESSAGE", "Keep at least one round type.");

  const wasUntimed = room.settings.speed === "untimed";
  applyGameMode(room, action);
  if (packsChange) applyPacks(room, action, inGame);
  if (action.packNames) room.packNames = { ...room.packNames, ...action.packNames };
  if (action.rounds !== undefined && Number.isInteger(action.rounds)) room.settings.rounds = clampRounds(action.rounds);
  Object.assign(room.settings, roundTypes);
  if (action.family !== undefined) room.settings.family = action.family;
  applySpeed(room.settings, action);
  if (room.settings.family) room.pool = room.pool.filter((item) => !containsBlocked(item.text));
  if (inGame) {
    applyTimerSwitch(room, wasUntimed, now, clock);
    replanRemainingRounds(room);
  }
  return changed(room);
};

/** Classic or Race is picked in the lobby only; a race length only from the offered ones. */
function applyGameMode(room: Room, action: SettingsChange): void {
  if (room.phase === "lobby" && action.mode) room.settings.mode = action.mode;
  if (action.raceMs !== undefined && RACE.DURATIONS.includes(action.raceMs)) room.settings.raceMs = action.raceMs;
}

function applyPacks(room: Room, action: SettingsChange, inGame: boolean): void {
  room.settings.packs = [...new Set(action.packs)].slice(0, CONFIG.MAX_PACKS);
  if (inGame && action.pool) room.pool = [...action.pool];
}

const clampRounds = (rounds: number): number => Math.min(CONFIG.ROUNDS_MAX, Math.max(CONFIG.ROUNDS_MIN, rounds));

/** A preset speed sets its timers; any custom timer makes the speed custom (clamped to the allowed ranges). */
function applySpeed(settings: Settings, action: SettingsChange): void {
  if (action.speed === "untimed") settings.speed = "untimed";
  else if (action.speed && action.speed !== "custom") {
    settings.speed = action.speed;
    settings.timers = { ...SPEED_PRESETS[action.speed] };
  }
  if (action.timers) {
    settings.speed = "custom";
    settings.timers = clampTimers(action.timers, settings.timers);
  }
}

/** Switching timers on or off takes effect in the current phase too. */
function applyTimerSwitch(room: Room, wasUntimed: boolean, now: number, clock: PhaseClock): void {
  const isUntimed = room.settings.speed === "untimed";
  if (room.paused || !isTimedBySetting(room.phase) || wasUntimed === isUntimed) return;
  room.deadline = isUntimed ? null : clock.after(now, phaseTimerMs(room)!);
}
