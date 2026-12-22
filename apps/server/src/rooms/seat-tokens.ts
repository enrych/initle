// A seat is found again by its device token, but the room keeps only the token's hash: its storage never holds a
// credential. The reducer compares them as it would the tokens.
import { type Room as RoomState, sha256Hex } from "@initle/core";

const HASHED = "sha256:";

/** What the room keeps of a device token. */
export const seatToken = async (deviceToken: string): Promise<string> => HASHED + (await sha256Hex(deviceToken));

const isHashed = (token: string) => token.startsWith(HASHED);

/** The room with every seat and ban that still holds a raw token (saved before tokens were hashed) hashed; null if none did. */
export async function withHashedSeatTokens(room: RoomState): Promise<RoomState | null> {
  const raw = Object.values(room.players).some((p) => !isHashed(p.token)) || room.banned.some((t) => !isHashed(t));
  if (!raw) return null;
  const hashed = async (token: string) => (isHashed(token) ? token : seatToken(token));
  const players = Object.fromEntries(await Promise.all(Object.entries(room.players).map(async ([id, p]) => [id, { ...p, token: await hashed(p.token) }] as const)));
  return { ...room, players, banned: await Promise.all(room.banned.map(hashed)) };
}
