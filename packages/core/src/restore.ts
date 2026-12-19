import { BUILT_IN_PACK_IDS } from "./packs";
import { normalizeMode } from "./protocol";
import { initialRoom } from "./reducer";
import type { Room } from "./types";

/** A room as saved in Durable Object storage, possibly by an older version, upgraded to the current shape. */
export function restoreRoom(saved: Room, code: string): Room {
  // Merge with defaults so rooms saved by an older version gain new fields.
  const defaults = initialRoom(code);
  let room: Room = { ...defaults, ...saved, settings: { ...defaults.settings, ...saved.settings } };
  // Rooms saved before the rename say mode "party": that is Classic.
  room.settings.mode = normalizeMode(room.settings.mode);
  // Rooms saved before the Set round was removed: a game stuck in its old Prep phase (or a Set round) goes back to the lobby.
  if ((room.phase as string) === "prep" || (room.round && (room.round.type as string) === "set")) {
    room = { ...room, phase: "lobby", deadline: null, round: null, plan: [], pool: [], paused: null };
  }
  // Custom packs were removed: rooms saved with one keep only built-in packs.
  const packs = room.settings.packs.filter((id) => BUILT_IN_PACK_IDS.includes(id));
  if (packs.length !== room.settings.packs.length) room = { ...room, settings: { ...room.settings, packs: packs.length ? packs : defaults.settings.packs } };
  return room;
}
