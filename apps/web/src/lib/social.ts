// Friends and leaderboards. Friends see each other's public friend code, never the device token.
import { CONFIG, MINUTE_MS } from "@initle/core/client";
import { call, callWithBody, withQuery } from "./http";
import { friendInvitePath } from "./routes";

export { cachedMe, ensureProfile, type Me } from "./player";

export type TodayResult = { guesses: number; solved: boolean; done: boolean; ms: number | null };
export type FriendRow = { id: string; name: string; avatar: string; me: boolean; lastSeen: number; streak: number; best: number; today: TodayResult | null };
export type Leaderboard = {
  day: number;
  total: number;
  top: { rank: number; id: string; name: string; avatar: string; me: boolean; today: TodayResult }[];
  streaks: { rank: number; id: string; name: string; avatar: string; me: boolean; streak: number; best: number }[];
  me: { rank: number; today: TodayResult } | null;
};
export type Profile = { id: string; name: string; avatar: string; streak: number; best: number };

const friendPath = (code: string) => `/api/friends/${encodeURIComponent(code)}`;

export const social = {
  friends: (day?: number) => call<{ day: number; players: FriendRow[] }>(withQuery("/api/friends", { day })),
  addFriend: (code: string) => callWithBody<{ ok: true; friend: { id: string; name: string; avatar: string } }>("/api/friends", "POST", { code }),
  removeFriend: (code: string) => call<{ ok: true }>(friendPath(code), { method: "DELETE" }),
  leaderboard: (day?: number) => call<Leaderboard>(withQuery("/api/leaderboard", { day })),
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

/** Sorts after any real guess count: a player with no result yet. */
const NO_GUESSES = 99;

/** Best first: solved, then fewer guesses, then faster. Players who haven't finished go last. */
export function rankFriends(rows: FriendRow[]): FriendRow[] {
  return [...rows].sort(
    (a, b) =>
      finishRank(a) - finishRank(b) ||
      (a.today?.guesses ?? NO_GUESSES) - (b.today?.guesses ?? NO_GUESSES) ||
      (a.today?.ms ?? Infinity) - (b.today?.ms ?? Infinity) ||
      b.streak - a.streak ||
      a.name.localeCompare(b.name),
  );
}

/** 0 solved, 1 finished without solving, 2 not finished. */
function finishRank(row: FriendRow): number {
  if (!row.today?.done) return 2;
  return row.today.solved ? 0 : 1;
}

export function resultLabel(today: TodayResult | null, stages: number = CONFIG.STAGES): string {
  if (!today) return "Not played yet";
  if (!today.done) return "Playing…";
  return today.solved ? `${today.guesses}/${stages}` : `X/${stages}`;
}
