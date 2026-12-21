import { PackIdSchema, normalizeMode } from "./protocol";
import { initialRoom } from "./reducer";
import type { Room } from "./types";

/**
 * A room as saved in Durable Object storage, possibly by an older version, upgraded to the current shape. Null for a
 * room that names its accounts by friend code instead of account id (saved by versions before account ids): the Room starts it afresh.
 */
export function restoreRoom(saved: Room, code: string): Room | null {
  if (!namesAccounts(saved)) return null;
  // Merge with defaults so rooms saved by an older version gain new fields.
  const defaults = initialRoom(code);
  let room: Room = { ...defaults, ...saved, settings: { ...defaults.settings, ...saved.settings } };
  // Rooms saved before the rename say mode "party": that is Classic.
  room.settings.mode = normalizeMode(room.settings.mode);
  // Rooms saved before the Set round was removed: a game stuck in its old Prep phase (or a Set round) goes back to the lobby.
  if ((room.phase as string) === "prep" || (room.round && (room.round.type as string) === "set")) {
    room = { ...room, phase: "lobby", deadline: null, round: null, plan: [], pool: [], paused: null };
  }
  // Custom packs (ids like c_1a2b3c4d) were removed: rooms saved with one keep only the others.
  const packs = room.settings.packs.filter((id) => PackIdSchema.safeParse(id).success);
  if (packs.length !== room.settings.packs.length) room = { ...room, settings: { ...room.settings, packs: packs.length ? packs : defaults.settings.packs } };
  return room;
}

/** Whether every seat and invite of a saved room names its account by account id (null for a guest seat). */
function namesAccounts(saved: Room): boolean {
  if ("ownerFriendId" in saved || "bannedFriends" in saved) return false;
  return Object.values(saved.players ?? {}).every((p) => p.accountId !== undefined) && (saved.invites ?? []).every((i) => i.accountId !== undefined);
}
