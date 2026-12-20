import { PackIdSchema, normalizeMode } from "./protocol";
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
  // Custom packs (ids like c_1a2b3c4d) were removed: rooms saved with one keep only the others.
  const packs = room.settings.packs.filter((id) => PackIdSchema.safeParse(id).success);
  if (packs.length !== room.settings.packs.length) room = { ...room, settings: { ...room.settings, packs: packs.length ? packs : defaults.settings.packs } };
  return room;
}

/** What a room saved before M2 (#94) has: accounts named by their friend codes. Gone in M3 (#95). */
type LegacyRoom = Omit<Room, "invites"> & {
  ownerFriendId?: string | null;
  bannedFriends?: string[];
  invites: (Omit<Room["invites"][number], "accountId" | "inviterAccountId"> & { accountId?: string; inviterAccountId?: string; inviterFriendId?: string })[];
};

/** Whether `room` (restored) still names accounts by friend code: then the Room upgrades it (upgradeRoomAccounts). */
export function needsAccountUpgrade(room: Room): boolean {
  const r = room as LegacyRoom;
  return "ownerFriendId" in r || "bannedFriends" in r || Object.values(r.players).some((p) => p.accountId === undefined) || r.invites.some((i) => i.accountId === undefined);
}

/** The friend codes a room saved before M2 names, for the Room's one lookup of their account ids. */
export function legacyFriendCodes(room: Room): string[] {
  const r = room as LegacyRoom;
  const codes = [
    ...Object.values(r.players).filter((p) => p.accountId === undefined).map((p) => p.friendId),
    ...r.invites.flatMap((i) => (i.accountId === undefined ? [i.friendId, i.inviterFriendId] : [])),
    r.ownerFriendId,
    ...(r.bannedFriends ?? []),
  ];
  return [...new Set(codes.filter((c): c is string => typeof c === "string" && c !== ""))];
}

/**
 * A room saved before M2, with every account named by its account id (`accounts`: friend code → account id). A code
 * with no account any more (a deleted guest) leaves a guest seat, and an invite no seat can match.
 */
export function upgradeRoomAccounts(room: Room, accounts: Map<string, string>): Room {
  const { ownerFriendId, bannedFriends, ...rest } = room as LegacyRoom;
  const of = (code: string | null | undefined) => (code ? (accounts.get(code) ?? null) : null);
  const players = Object.fromEntries(
    Object.entries(rest.players).map(([id, p]) => {
      if (p.accountId !== undefined) return [id, p];
      const accountId = of(p.friendId);
      return [id, { ...p, accountId, friendId: accountId ? p.friendId : null }];
    }),
  );
  const invites = rest.invites.map(({ inviterFriendId, ...i }) => ({
    ...i,
    accountId: i.accountId ?? of(i.friendId) ?? "",
    inviterAccountId: i.inviterAccountId ?? of(inviterFriendId) ?? "",
  }));
  return {
    ...rest,
    players,
    invites,
    ownerAccountId: rest.ownerAccountId ?? of(ownerFriendId),
    bannedAccounts: [...(rest.bannedAccounts ?? []), ...(bannedFriends ?? []).map(of).filter((a): a is string => a !== null)],
  };
}
