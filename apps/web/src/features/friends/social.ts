// Friends and leaderboards. Friends see each other's public friend code, never the player's token.
import { MINUTE_MS, type FriendRow, type Leaderboard, type Profile } from "@initle/core/client";
import { call, callWithBody } from "../../shared/api/http";
import { friendInvitePath } from "../../shared/routing/routes";
import { plural } from "../../shared/ui/plural";

const friendPath = (code: string) => `/api/friends/${encodeURIComponent(code)}`;

export const social = {
  friends: () => call<{ players: FriendRow[] }>("/api/friends"),
  addFriend: (code: string) => callWithBody<{ ok: true; friend: { id: string; name: string } }>("/api/friends", "POST", { code }),
  removeFriend: (code: string) => call<{ ok: true }>(friendPath(code), { method: "DELETE" }),
  leaderboard: () => call<Leaderboard>("/api/leaderboard"),
  profile: (code: string) => call<Profile>(`/api/players/${encodeURIComponent(code)}`),
};

export const friendUrl = (code: string) => `${location.origin}${friendInvitePath(code)}`;

const ACTIVE_NOW_MINUTES = 2;

/** "active now" (under 2 minutes), "active 12m ago", "active 3h ago", "active 2d ago". 0 = never seen. */
export function lastSeenLabel(ms: number, now: number): string {
  if (!ms) return "";
  const minutes = Math.floor((now - ms) / MINUTE_MS);
  if (minutes < ACTIVE_NOW_MINUTES) return "active now";
  if (minutes < 60) return `active ${minutes}m ago`;
  if (minutes < 24 * 60) return `active ${Math.floor(minutes / 60)}h ago`;
  return `active ${Math.floor(minutes / (24 * 60))}d ago`;
}

/** A row of today's Daily among me and my friends, with its place: null until their game is over. */
export type FriendTodayRow = FriendRow & { rank: number | null };

/**
 * Today's Daily among me and my friends, ranked, at most `limit` rows: always with mine, at my own place, as the last
 * row when I'm placed past the limit.
 */
export function listFriendsToday(rows: FriendRow[], limit = rows.length): FriendTodayRow[] {
  const ranked = rankFriendsToday(rows).map((row, i) => ({ ...row, rank: row.score === null ? null : i + 1 }));
  const shown = ranked.slice(0, limit);
  const mine = ranked.find((row) => row.me);
  if (!mine || shown.includes(mine)) return shown;
  return [...shown.slice(0, limit - 1), mine];
}

/** "14 names" once their game of today's Daily is over; "Not yet" before. */
export function scoreLabel(score: FriendRow["score"]): string {
  return score === null ? "Not yet" : `${score} ${plural(score, "name")}`;
}

/** Highest score first, then those still to finish; by streak, then name, within each. */
function rankFriendsToday(rows: FriendRow[]): FriendRow[] {
  return [...rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.streak - a.streak || a.name.localeCompare(b.name));
}
