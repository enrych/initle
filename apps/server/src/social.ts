// Players, friends and Daily leaderboards.
// A player is identified by a secret device token (sent as `x-initle-token`, stored hashed) and
// shown to others by a public friend code (`players.id`). Each player also has a private, permanent
// account id (`players.account_id`, a UUIDv7): it is never sent to the browser. No emails.
// Every visitor gets a player on their first request that carries a token (ensurePlayer).
import { AVATARS, checkName, suggestName, uuidv7 } from "@initle/core";

export const TOKEN_HEADER = "x-initle-token";
const TOKEN_RE = /^[0-9a-f]{16,128}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Friend codes are 6 characters, 7 once 6-character codes fill up (see codeLength). */
export const FRIEND_CODE_RE = /^[A-HJ-NP-Z2-9]{6,7}$/;
const MAX_FRIENDS = 200;
const BOARD_SIZE = 50;

export type Player = {
  id: string;
  /** Private: never put this in a response or a room view. */
  account_id: string;
  name: string;
  avatar: string;
  hidden: number;
  cur_streak: number;
  best_streak: number;
  last_solved_day: number;
};

export type TodayResult = { guesses: number; solved: boolean; done: boolean; ms: number | null };

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const validToken = (t: string) => TOKEN_RE.test(t);

export function readToken(req: Request): string | null {
  const t = req.headers.get(TOKEN_HEADER)?.trim().toLowerCase();
  return t && TOKEN_RE.test(t) ? t : null;
}

function newCode(length: number): string {
  return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * 32 ** 6;
const CODE_CHECK_MS = 60 * 60 * 1000;
let codeLen = { length: 6, at: 0 };

/**
 * MAX(rowid) instead of COUNT(*): one index lookup, not a scan of every player (D1 bills rows read).
 * It counts every player ever created, deleted guests too, so it can only grow codes early, never late.
 * Checked at most once an hour per isolate, and never again once codes are 7 long.
 */
async function codeLength(db: D1Database): Promise<number> {
  if (codeLen.length === 7 || Date.now() - codeLen.at < CODE_CHECK_MS) return codeLen.length;
  const row = await db.prepare("SELECT MAX(rowid) AS n FROM players").first<{ n: number | null }>();
  codeLen = { length: (row?.n ?? 0) >= CODE_GROW_AT ? 7 : 6, at: Date.now() };
  return codeLen.length;
}

/** Streak as it stands today: a streak survives until the day after its last solve ends. */
export function liveStreak(p: Pick<Player, "cur_streak" | "last_solved_day">, today: number): number {
  return p.last_solved_day >= today - 1 ? p.cur_streak : 0;
}

/** `mayRepair`: asked before the one write below (ensurePlayer passes its new-player gate, which says no while writes are paused). */
export async function findPlayer(db: D1Database, token: string, mayRepair?: MayCreate): Promise<Player | null> {
  const find = async () =>
    db
      .prepare(
        "SELECT p.id, p.account_id, p.name, p.avatar, p.hidden, p.cur_streak, p.best_streak, p.last_solved_day FROM player_tokens t JOIN players p ON p.id = t.player_id WHERE t.token_hash = ?",
      )
      .bind(await sha256(token))
      .first<Player>();
  const p = await find();
  if (!p || p.account_id) return p;
  if (mayRepair && !(await mayRepair())) return null;
  // Made by the previous Worker version while this one was deploying (after the backfill): give it one now.
  await db.prepare("UPDATE players SET account_id = ? WHERE id = ? AND account_id IS NULL").bind(uuidv7(), p.id).run();
  return find();
}

/** Whether this request may create a new player row. Asked only when the token has none. */
export type MayCreate = () => Promise<boolean>;

export const requestIp = (req: Request): string => req.headers.get("cf-connecting-ip") ?? "local";

/**
 * Create the player for this token, or update their name/avatar. Returns an error if the name is rejected or over
 * the new-player limit. `known`: the token's player (or null: none) when the caller already looked it up.
 */
export async function upsertPlayer(
  db: D1Database,
  token: string,
  input: { name: string; avatar: string; hidden?: boolean },
  mayCreate: MayCreate,
  known?: Player | null,
): Promise<{ player: Player } | { error: string }> {
  const name = checkName(input.name);
  if (!name.ok) return { error: name.message };
  const avatar = input.avatar.slice(0, 16);
  const now = Date.now();
  const existing = known !== undefined ? known : await findPlayer(db, token);
  if (existing) {
    const hidden = input.hidden === undefined ? existing.hidden : input.hidden ? 1 : 0;
    await db.prepare("UPDATE players SET name = ?, avatar = ?, hidden = ?, last_seen = ? WHERE id = ?").bind(name.text, avatar, hidden, now, existing.id).run();
    if (hidden !== existing.hidden || name.text !== existing.name || avatar !== existing.avatar) forgetBoards();
    return { player: { ...existing, name: name.text, avatar, hidden } };
  }
  if (!(await mayCreate())) return { error: TOO_MANY };
  return { player: await createPlayer(db, token, name.text, avatar, input.hidden ? 1 : 0) };
}

export const TOO_MANY = "Too many new players from your network. Try again in a minute.";

/**
 * A new player for this token: random friend code (retried on a clash), new account id.
 * If a parallel request registered the token first, that player is returned instead.
 */
async function createPlayer(db: D1Database, token: string, name: string, avatar: string, hidden: number): Promise<Player> {
  const hash = await sha256(token);
  const length = await codeLength(db);
  const now = Date.now();
  for (let attempt = 0; ; attempt++) {
    const id = newCode(length);
    const accountId = uuidv7(now);
    try {
      await db.batch([
        db
          .prepare("INSERT INTO players (id, account_id, name, avatar, hidden, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(id, accountId, name, avatar, hidden, now, now),
        db.prepare("INSERT INTO player_tokens (token_hash, player_id, created_at) VALUES (?, ?, ?)").bind(hash, id, now),
      ]);
      return { id, account_id: accountId, name, avatar, hidden, cur_streak: 0, best_streak: 0, last_solved_day: 0 };
    } catch (e) {
      // A collision on the friend code: try another. Anything else (e.g. the token was registered
      // by a parallel request) falls through to a lookup.
      const raced = await findPlayer(db, token);
      if (raced) return raced;
      if (attempt === 5) throw e;
    }
  }
}

/**
 * The player behind this token, created on the spot for a new visitor: there is no "no player" state.
 * `seed` names a new player (the room join message carries one); otherwise they get a suggested name.
 * Null only when `mayCreate` refuses (too many new players from one IP): the request then goes on as a guest.
 */
export async function ensurePlayer(db: D1Database, token: string, mayCreate: MayCreate, seed?: { name: string; avatar: string }): Promise<Player | null> {
  const found = await findPlayer(db, token, mayCreate);
  if (found) return found;
  if (!(await mayCreate())) return null;
  const name = seed ? checkName(seed.name) : null;
  const avatar = seed && (AVATARS as readonly string[]).includes(seed.avatar) ? seed.avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)]!;
  return createPlayer(db, token, name?.ok ? name.text : suggestName(), avatar, 0);
}

/** Token hash → account id, so hot paths (Solo, analytics) skip D1. Short-lived: sign-in can move a token. */
const accounts = new Map<string, { id: string; at: number }>();
const ACCOUNT_TTL_MS = 10 * 60 * 1000;
const MAX_ACCOUNTS = 10_000;

/**
 * The account behind this token, creating the player for a new visitor (null if `mayCreate` refuses). From this
 * isolate's cache when it can (no D1); `player` is set only when it was looked up, so a caller can reuse it.
 */
export async function accountFor(db: D1Database, token: string, mayCreate: MayCreate): Promise<{ accountId: string; player?: Player } | null> {
  const hash = await sha256(token);
  const hit = accounts.get(hash);
  if (hit && Date.now() - hit.at < ACCOUNT_TTL_MS) return { accountId: hit.id };
  const player = await ensurePlayer(db, token, mayCreate);
  if (!player) return null;
  rememberAccount(hash, player.account_id);
  return { accountId: player.account_id, player };
}

/** The account id behind this token (see accountFor). */
export const accountIdFor = async (db: D1Database, token: string, mayCreate: MayCreate): Promise<string | null> =>
  (await accountFor(db, token, mayCreate))?.accountId ?? null;

function rememberAccount(hash: string, id: string) {
  accounts.delete(hash);
  accounts.set(hash, { id, at: Date.now() });
  if (accounts.size > MAX_ACCOUNTS) accounts.delete(accounts.keys().next().value!);
}

/** This isolate forgets a token's account (it signed in elsewhere or out). */
export const forgetToken = (hash: string) => void accounts.delete(hash);

export async function publicProfile(db: D1Database, id: string, today: number) {
  const p = await db.prepare("SELECT id, name, avatar, cur_streak, best_streak, last_solved_day FROM players WHERE id = ?").bind(id).first<Player>();
  return p ? { id: p.id, name: p.name, avatar: p.avatar, streak: liveStreak(p, today), best: p.best_streak } : null;
}

export async function addFriend(db: D1Database, me: Player, code: string): Promise<{ ok: true; friend: { id: string; name: string; avatar: string } } | { error: string }> {
  if (code === me.id) return { error: "That's your own code." };
  const friend = await db.prepare("SELECT id, name, avatar FROM players WHERE id = ?").bind(code).first<{ id: string; name: string; avatar: string }>();
  if (!friend) return { error: "No player with that code." };
  const count = await db.prepare("SELECT COUNT(*) AS n FROM friends WHERE player_id = ?").bind(me.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_FRIENDS) return { error: `You can have up to ${MAX_FRIENDS} friends.` };
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(me.id, friend.id, now),
    db.prepare("INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(friend.id, me.id, now),
  ]);
  return { ok: true, friend };
}

export async function removeFriend(db: D1Database, me: Player, code: string) {
  await db.batch([
    db.prepare("DELETE FROM friends WHERE player_id = ? AND friend_id = ?").bind(me.id, code),
    db.prepare("DELETE FROM friends WHERE player_id = ? AND friend_id = ?").bind(code, me.id),
  ]);
}

type BoardRow = { id: string; name: string; avatar: string; last_seen?: number; guesses: number; solved: number; done: number; ms: number | null; cur_streak: number; best_streak: number; last_solved_day: number };

const toResult = (r: Pick<BoardRow, "guesses" | "solved" | "done" | "ms">): TodayResult => ({ guesses: r.guesses, solved: !!r.solved, done: !!r.done, ms: r.ms });

/** Me plus my friends, each with today's result (if played) and streaks. */
export async function friendsBoard(db: D1Database, me: Player, day: number, today: number) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.avatar, p.cur_streak, p.best_streak, p.last_solved_day, p.last_seen,
              r.guesses, r.solved, r.done, (r.finished_at - r.started_at) AS ms
         FROM players p
         LEFT JOIN daily_results r ON r.player_id = p.id AND r.day = ?
        WHERE p.id = ? OR p.id IN (SELECT friend_id FROM friends WHERE player_id = ?)`,
    )
    .bind(day, me.id, me.id)
    .all<BoardRow>();
  return (results ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    avatar: r.avatar,
    me: r.id === me.id,
    lastSeen: r.last_seen ?? 0,
    streak: liveStreak(r, today),
    best: r.best_streak,
    today: r.guesses ? toResult(r) : null,
  }));
}

type Boards = { top: BoardRow[]; total: number; streaks: BoardRow[] };

/**
 * The global boards are the same for every viewer, so each isolate keeps them 10 s per day (#93): views cost
 * no D1 reads in between. Short on purpose: a player who hides leaves every isolate's boards within 10 s.
 * This isolate drops them at once when one of its requests changes them (forgetBoards).
 */
const BOARDS_TTL_MS = 10_000;
const boardsCache = new Map<string, { at: number; boards: Boards }>();

/** A Daily finished or a player hid or showed themself here: the next view reads the boards again. */
export const forgetBoards = () => boardsCache.clear();

async function readBoards(db: D1Database, day: number, today: number): Promise<Boards> {
  const key = `${day}:${today}`;
  const hit = boardsCache.get(key);
  if (hit && Date.now() - hit.at < BOARDS_TTL_MS) return hit.boards;
  const order = "r.solved DESC, r.guesses ASC, (r.finished_at - r.started_at) ASC";
  const [top, total, streaks] = await db.batch([
    db
      .prepare(
        `SELECT p.id, p.name, p.avatar, r.guesses, r.solved, r.done, (r.finished_at - r.started_at) AS ms
           FROM daily_results r JOIN players p ON p.id = r.player_id
          WHERE r.day = ? AND r.done = 1 AND p.hidden = 0
          ORDER BY ${order} LIMIT ${BOARD_SIZE}`,
      )
      .bind(day),
    db.prepare("SELECT COUNT(*) AS n FROM daily_results r JOIN players p ON p.id = r.player_id WHERE r.day = ? AND r.done = 1 AND p.hidden = 0").bind(day),
    db
      .prepare(
        `SELECT id, name, avatar, cur_streak, best_streak, last_solved_day FROM players
          WHERE hidden = 0 AND cur_streak > 0 AND last_solved_day >= ?
          ORDER BY cur_streak DESC, last_solved_day DESC LIMIT ${BOARD_SIZE}`,
      )
      .bind(today - 1),
  ]);
  const boards = { top: (top!.results ?? []) as BoardRow[], total: (total!.results?.[0] as { n: number } | undefined)?.n ?? 0, streaks: (streaks!.results ?? []) as BoardRow[] };
  boardsCache.set(key, { at: Date.now(), boards });
  if (boardsCache.size > 16) boardsCache.delete(boardsCache.keys().next().value!);
  return boards;
}

/** My result and rank for one Daily, always read fresh (one query): null until I finish. Hidden players don't push me down. */
async function myRank(db: D1Database, day: number, me: Player): Promise<{ rank: number; today: TodayResult } | null> {
  const r = await db
    .prepare(
      `SELECT m.guesses, m.solved, m.done, (m.finished_at - m.started_at) AS ms,
              (SELECT COUNT(*) FROM daily_results r JOIN players p ON p.id = r.player_id
                WHERE r.day = m.day AND r.done = 1 AND p.hidden = 0 AND r.player_id != m.player_id
                  AND (r.solved > m.solved OR (r.solved = m.solved AND (r.guesses < m.guesses
                       OR (r.guesses = m.guesses AND (r.finished_at - r.started_at) < (m.finished_at - m.started_at)))))) AS better
         FROM daily_results m WHERE m.player_id = ? AND m.day = ? AND m.done = 1`,
    )
    .bind(me.id, day)
    .first<{ guesses: number; solved: number; done: number; ms: number; better: number }>();
  return r ? { rank: r.better + 1, today: toResult(r) } : null;
}

/** Global ranking for one Daily: solved first, then fewest guesses, then fastest. Hidden players are left out. */
export async function globalBoard(db: D1Database, day: number, today: number, me: Player | null) {
  const [boards, mine] = await Promise.all([readBoards(db, day, today), me ? myRank(db, day, me) : null]);
  return {
    day,
    total: boards.total,
    top: boards.top.map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, avatar: r.avatar, me: r.id === me?.id, today: toResult(r) })),
    streaks: boards.streaks.map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, avatar: r.avatar, me: r.id === me?.id, streak: r.cur_streak, best: r.best_streak })),
    me: mine,
  };
}
