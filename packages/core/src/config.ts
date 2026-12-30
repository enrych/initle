import { HOUR_MS } from "./time";
import type { RoomPhase } from "./rooms/types";

export const CONFIG = {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 10,
  NAME_MAX: 16,
} as const;

/** A room invite counts as open (and holds a place) for 5 minutes; expiry is computed, never stored. */
export const INVITE_TTL_MS = 300_000;

export const ROOM_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"; // no vowels: codes never spell words
/** Length of newly generated room codes. Moving to 5 letters is a one-line change here: 4- and 5-letter codes are already accepted everywhere. */
export const ROOM_CODE_LENGTH = 4;
/** Accepted lengths when validating or joining: both 4 and 5 now, so old and new rooms coexist across the switch. */
export const ROOM_CODE_MIN_LENGTH = Math.min(4, ROOM_CODE_LENGTH);
export const ROOM_CODE_MAX_LENGTH = Math.max(5, ROOM_CODE_LENGTH);
export const ROOM_CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_MIN_LENGTH},${ROOM_CODE_MAX_LENGTH}}$`);

/** A player's friend code: no I, O, 0 or 1, which read alike (the players table's check spells the same rule). */
export const FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** New codes are short until players fill much of that space, then one longer; both stay valid. */
export const FRIEND_CODE_SHORT_LENGTH = 6;
export const FRIEND_CODE_LONG_LENGTH = 7;
export const FRIEND_CODE_RE = new RegExp(`^[${FRIEND_CODE_ALPHABET}]{${FRIEND_CODE_SHORT_LENGTH},${FRIEND_CODE_LONG_LENGTH}}$`);

/** How long a room with nobody connected keeps its code: a game paused mid-way 6 h, a lobby or finished room 1 h. */
export const IDLE_TTL_PAUSED_MS = 6 * HOUR_MS;
export const IDLE_TTL_DONE_MS = HOUR_MS;
export function idleTtlMs(phase: RoomPhase): number {
  return phase === "lobby" || phase === "final" ? IDLE_TTL_DONE_MS : IDLE_TTL_PAUSED_MS;
}
/** The longest a room keeps its code with nobody connected, whatever its phase. */
export const LONGEST_IDLE_TTL_MS = Math.max(IDLE_TTL_PAUSED_MS, IDLE_TTL_DONE_MS);
export const AVATARS = ["🦊", "🐼", "🐸", "🦉", "🐙", "🦄", "🐯", "🐧", "🐨", "🦖", "🐝", "🦩", "🐳", "🦁", "🐢", "🐵"] as const;
export const isAvatar = (value: string): boolean => (AVATARS as readonly string[]).includes(value);
