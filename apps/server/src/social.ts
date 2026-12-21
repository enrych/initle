// Players, friends and Daily leaderboards.
// A player is identified by a secret device token (sent as `x-initle-token`, stored hashed in `devices`) and
// shown to others by a public friend code (`players.friend_code`). Each player also has a private, permanent
// account id (`players.account_id`, a UUIDv7): it is never sent to the browser. `players.id` is the database's own
// key (#94): it never leaves this layer. No emails.
// Every visitor gets a player on their first request that carries a token (ensurePlayer).
import { AVATARS, CONFIG, HOUR_MS, MINUTE_MS, checkName, dateDay, dayDate, dayNumber, localDay, pick, randomString, setBounded, sha256Hex, suggestName, uuidv7 } from "@initle/core";
import { RANK, finished } from "./db";

export const TOKEN_HEADER = "x-initle-token";
const TOKEN_RE = /^[0-9a-f]{16,128}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Friend codes are 6 characters, 7 once 6-character codes fill up (see codeLength). */
export const FRIEND_CODE_RE = /^[A-HJ-NP-Z2-9]{6,7}$/;
const MAX_FRIENDS = 200;
const BOARD_SIZE = 50;
/** Extra streak-board candidates read, for the few whose streak lapsed on their own date but not on UTC's. */
const STREAK_SLACK = 25;

export type Player = {
  /** Internal: never in a response, a room or analytics. */
  id: number;
  /** Private: never put this in a response or a room view. */
  account_id: string;
  /** Public: the only id the browser sees. */
  friend_code: string;
  name: string;
  avatar: string;
  show_on_leaderboard: number;
  cur_streak: number;
  best_streak: number;
  last_solved_puzzle_id: string | null;
  /** The daily_date of last_solved_puzzle_id (read with the player): the streak lives while it's yesterday or later. */
  last_solved_date: string | null;
  /** IANA zone (#91): decides the player's today when a request doesn't name one, and when reminders go out. */
  time_zone: string | null;
  /** 1: send a reminder before the streak breaks (#91). The settings opt-out sets 0. */
  streak_reminders: number;
  /** 1 if the player has a saved sign-in (identities), for analytics' is_signed_in. */
  signed_in: number;
};

/** A Player as every query reads it: `p` is players, `z` the puzzle last solved (LAST_SOLVED). */
export const PLAYER_COLUMNS =
  "p.id, p.account_id, p.friend_code, p.name, p.avatar, p.show_on_leaderboard, p.cur_streak, p.best_streak, p.last_solved_puzzle_id, z.daily_date AS last_solved_date, p.time_zone, p.streak_reminders, " +
  "EXISTS (SELECT 1 FROM identities i WHERE i.player_id = p.id) AS signed_in";
export const LAST_SOLVED = "LEFT JOIN puzzles z ON z.id = p.last_solved_puzzle_id";

export type TodayResult = { guesses: number; solved: boolean; done: boolean; ms: number | null };

export const validToken = (t: string) => TOKEN_RE.test(t);

export function readToken(req: Request): string | null {
  const t = req.headers.get(TOKEN_HEADER)?.trim().toLowerCase();
  return t && TOKEN_RE.test(t) ? t : null;
}

/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * 32 ** 6;
const CODE_CHECK_MS = HOUR_MS;
let codeLen = { length: 6, at: 0 };

/**
 * MAX(id) instead of COUNT(*): one index lookup, not a scan of every player (D1 bills rows read).
 * It counts players made, deleted guests mostly too, so it grows codes early rather than late.
 * Checked at most once an hour per isolate, and never again once codes are 7 long.
 */
async function codeLength(db: D1Database): Promise<number> {
  if (codeLen.length === 7 || Date.now() - codeLen.at < CODE_CHECK_MS) return codeLen.length;
  const row = await db.prepare("SELECT MAX(id) AS n FROM players").first<{ n: number | null }>();
  codeLen = { length: (row?.n ?? 0) >= CODE_GROW_AT ? 7 : 6, at: Date.now() };
  return codeLen.length;
}

/** Streak as it stands on day `today` (the player's own today): a streak survives until the day after its last solve ends. */
export function liveStreak(p: Pick<Player, "cur_streak" | "last_solved_date">, today: number): number {
  return p.last_solved_date !== null && p.last_solved_date >= dayDate(today - 1) ? p.cur_streak : 0;
}

/** A player's Daily record: the account owns it, so every device shows the same streak and totals. */
export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };

/** Solves by stage, as SQL: one column per stage, `s0` solved at the first attempt. */
const SOLVES_BY_STAGE = Array.from({ length: CONFIG.STAGES }, (_, stage) => `COALESCE(SUM(r.solved_at IS NOT NULL AND ${RANK.attempts("r")} = ${stage + 1}), 0) AS s${stage}`).join(", ");

/** The statement that reads player `playerId`'s record (toDailyRecord turns its row into one), for a batch of its own. */
export function dailyRecordQuery(db: D1Database, playerId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT p.cur_streak, p.best_streak, z.daily_date AS last_solved_date, COUNT(r.puzzle_id) AS played,
          COALESCE(SUM(r.solved_at IS NOT NULL), 0) AS wins, MAX(rz.daily_date) AS last_played_date, ${SOLVES_BY_STAGE}
        FROM players p ${LAST_SOLVED}
        LEFT JOIN daily_results r ON r.player_id = p.id AND ${finished("r")}
        LEFT JOIN puzzles rz ON rz.id = r.puzzle_id
        WHERE p.id = ?
        GROUP BY p.id`,
    )
    .bind(playerId);
}

type DailyRecordRow = { cur_streak: number; best_streak: number; last_solved_date: string | null; played: number; wins: number; last_played_date: string | null } & Record<string, number>;

/** The record as it stands on day `today` (the player's own today). No row (no such player): an empty record. */
export function toDailyRecord(row: DailyRecordRow | null | undefined, today: number): DailyRecord {
  if (!row) return { played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: Array(CONFIG.STAGES).fill(0) };
  return {
    played: row.played,
    wins: row.wins,
    streak: liveStreak(row, today),
    best: row.best_streak,
    lastDay: row.last_played_date ? dateDay(row.last_played_date) : 0,
    dist: Array.from({ length: CONFIG.STAGES }, (_, stage) => row[`s${stage}`] ?? 0),
  };
}

export async function readDailyRecord(db: D1Database, playerId: number, today: number): Promise<DailyRecord> {
  return toDailyRecord(await dailyRecordQuery(db, playerId).first<DailyRecordRow>(), today);
}

export async function findPlayer(db: D1Database, token: string): Promise<Player | null> {
  return db
    .prepare(`SELECT ${PLAYER_COLUMNS} FROM devices t JOIN players p ON p.id = t.player_id ${LAST_SOLVED} WHERE t.token_hash = ?`)
    .bind(await sha256Hex(token))
    .first<Player>();
}

/** Whether this request may create a new player row. Asked only when the token has none. */
export type MayCreate = () => Promise<boolean>;

export const requestIp = (req: Request): string => req.headers.get("cf-connecting-ip") ?? "local";

/**
 * Create the player for this token, or update their name/avatar. Returns an error if the name is rejected or over
 * the new-player limit. `known`: the token's player (or null: none) when the caller already looked it up.
 * `hidden` is the wire name of "not on the global boards" (show_on_leaderboard = 0).
 */
export async function upsertPlayer(
  db: D1Database,
  token: string,
  input: { name: string; avatar: string; hidden?: boolean; reminders?: boolean },
  mayCreate: MayCreate,
  known?: Player | null,
): Promise<{ player: Player } | { error: string }> {
  const name = checkName(input.name);
  if (!name.ok) return { error: name.message };
  const avatar = input.avatar.slice(0, 16);
  const now = Date.now();
  const existing = known !== undefined ? known : await findPlayer(db, token);
  if (existing) {
    const show = input.hidden === undefined ? existing.show_on_leaderboard : input.hidden ? 0 : 1;
    const remind = input.reminders === undefined ? existing.streak_reminders : input.reminders ? 1 : 0;
    await db
      .prepare("UPDATE players SET name = ?, avatar = ?, show_on_leaderboard = ?, streak_reminders = ?, last_seen_at = ? WHERE id = ?")
      .bind(name.text, avatar, show, remind, now, existing.id)
      .run();
    if (show !== existing.show_on_leaderboard || name.text !== existing.name || avatar !== existing.avatar) forgetBoards();
    return { player: { ...existing, name: name.text, avatar, show_on_leaderboard: show, streak_reminders: remind } };
  }
  if (!(await mayCreate())) return { error: TOO_MANY };
  const made = await createPlayer(db, token, name.text, avatar, input.hidden ? 0 : 1);
  if (input.reminders === false) {
    await db.prepare("UPDATE players SET streak_reminders = 0 WHERE id = ?").bind(made.id).run();
    made.streak_reminders = 0;
  }
  return { player: made };
}

export const TOO_MANY = "Too many new players from your network. Try again in a minute.";

/**
 * A new player for this token: random friend code (retried on a clash), new account id.
 * If a parallel request registered the token first, that player is returned instead.
 */
async function createPlayer(db: D1Database, token: string, name: string, avatar: string, show: number): Promise<Player> {
  const hash = await sha256Hex(token);
  const length = await codeLength(db);
  const now = Date.now();
  for (let attempt = 0; ; attempt++) {
    const code = randomString(CODE_ALPHABET, length);
    const accountId = uuidv7(now);
    try {
      // One transaction: a token already taken (a parallel request) leaves no player behind.
      const [made] = await db.batch<{ id: number }>([
        db
          .prepare("INSERT INTO players (account_id, friend_code, name, avatar, show_on_leaderboard, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
          .bind(accountId, code, name, avatar, show, now, now),
        db.prepare("INSERT INTO devices (token_hash, player_id, created_at) SELECT ?, id, ? FROM players WHERE account_id = ?").bind(hash, now, accountId),
      ]);
      const id = made!.results[0]!.id;
      return { id, account_id: accountId, friend_code: code, name, avatar, show_on_leaderboard: show, cur_streak: 0, best_streak: 0, last_solved_puzzle_id: null, last_solved_date: null, time_zone: null, streak_reminders: 1, signed_in: 0 };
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
 * The player behind this token, created on the spot (with a suggested name) for a new visitor. Only the HTTP
 * path creates players; rooms just look them up (room.ts accountFor).
 * Null only when `mayCreate` refuses (too many new players from one IP): the request then goes on as a guest.
 */
export async function ensurePlayer(db: D1Database, token: string, mayCreate: MayCreate): Promise<Player | null> {
  const found = await findPlayer(db, token);
  if (found) return found;
  if (!(await mayCreate())) return null;
  return createPlayer(db, token, suggestName(), pick(AVATARS), 1);
}

/** Token hash → account id, so hot paths (Solo, analytics) skip D1. Short-lived: sign-in can move a token. */
const accounts = new Map<string, { id: string; at: number }>();
const ACCOUNT_TTL_MS = 10 * MINUTE_MS;
const MAX_ACCOUNTS = 10_000;

/**
 * The account behind this token, creating the player for a new visitor (null if `mayCreate` refuses). From this
 * isolate's cache when it can (no D1); `player` is set only when it was looked up, so a caller can reuse it.
 */
export async function accountFor(db: D1Database, token: string, mayCreate: MayCreate): Promise<{ accountId: string; player?: Player } | null> {
  const hash = await sha256Hex(token);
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
  setBounded(accounts, hash, { id, at: Date.now() }, MAX_ACCOUNTS);
}

/** This isolate forgets a token's account (it signed in elsewhere or out). */
export const forgetToken = (hash: string) => void accounts.delete(hash);

/**
 * Delete the player behind this token, for good (#105): one statement, and the foreign keys (ON DELETE CASCADE)
 * remove its devices, sign-ins, friends (both ways), Daily results, Solo progress, push subscriptions and room
 * invites (sent and received). Returns the deleted account id, or null when the token has no player (already
 * deleted, or never made): deleting twice is harmless. This isolate forgets the account and its boards at once;
 * other isolates' caches expire on their own (accounts: 10 min, ids only; boards: 10 s).
 */
export async function deleteAccount(db: D1Database, token: string): Promise<string | null> {
  const hash = await sha256Hex(token);
  const gone = await db
    .prepare("DELETE FROM players WHERE id = (SELECT player_id FROM devices WHERE token_hash = ?) RETURNING account_id")
    .bind(hash)
    .first<{ account_id: string }>();
  forgetToken(hash);
  if (!gone) return null;
  // The account's other devices, as this isolate cached them.
  for (const [h, a] of accounts) if (a.id === gone.account_id) accounts.delete(h);
  forgetBoards();
  return gone.account_id;
}

/** A player's streak as it stands at `now` on their own date (#91: their time zone, not the viewer's). */
const ownStreak = (p: Pick<Player, "cur_streak" | "last_solved_date" | "time_zone">, now: number) => liveStreak(p, localDay(p.time_zone, now));

export async function publicProfile(db: D1Database, code: string, now = Date.now()) {
  const p = await db.prepare(`SELECT ${PLAYER_COLUMNS} FROM players p ${LAST_SOLVED} WHERE p.friend_code = ?`).bind(code).first<Player>();
  return p ? { id: p.friend_code, name: p.name, avatar: p.avatar, streak: ownStreak(p, now), best: p.best_streak } : null;
}

export async function addFriend(db: D1Database, me: Player, code: string): Promise<{ ok: true; friend: { id: string; name: string; avatar: string } } | { error: string }> {
  if (code === me.friend_code) return { error: "That's your own code." };
  const friend = await db.prepare("SELECT id, friend_code, name, avatar FROM players WHERE friend_code = ?").bind(code).first<{ id: number; friend_code: string; name: string; avatar: string }>();
  if (!friend) return { error: "No player with that code." };
  const count = await db.prepare("SELECT COUNT(*) AS n FROM friends WHERE player_id = ?").bind(me.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_FRIENDS) return { error: `You can have up to ${MAX_FRIENDS} friends.` };
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(me.id, friend.id, now),
    db.prepare("INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(friend.id, me.id, now),
  ]);
  return { ok: true, friend: { id: friend.friend_code, name: friend.name, avatar: friend.avatar } };
}

export async function removeFriend(db: D1Database, me: Player, code: string) {
  await db
    .prepare(
      `DELETE FROM friends WHERE (player_id = ?1 AND friend_id = (SELECT id FROM players WHERE friend_code = ?2))
                              OR (friend_id = ?1 AND player_id = (SELECT id FROM players WHERE friend_code = ?2))`,
    )
    .bind(me.id, code)
    .run();
}

type BoardRow = {
  friend_code: string;
  name: string;
  avatar: string;
  last_seen_at?: number;
  guesses: number | null;
  solved: number;
  done: number;
  ms: number | null;
  cur_streak: number;
  best_streak: number;
  last_solved_date: string | null;
  time_zone: string | null;
};

/** A game's columns as the boards read them (`r`: daily_results). */
const resultColumns = (t: string) => `${RANK.attempts(t)} AS guesses, ${t}.solved_at IS NOT NULL AS solved, ${finished(t)} AS done, ${RANK.ms(t)} AS ms`;

const toResult = (r: Pick<BoardRow, "guesses" | "solved" | "done" | "ms">): TodayResult => ({ guesses: r.guesses ?? 0, solved: !!r.solved, done: !!r.done, ms: r.ms });

/** Me plus my friends, each with the Daily `puzzleId`'s result (if played) and streaks as of `now`, each on their own date. */
export async function friendsBoard(db: D1Database, me: Player, puzzleId: string, now = Date.now()) {
  const { results } = await db
    .prepare(
      `SELECT p.friend_code, p.name, p.avatar, p.cur_streak, p.best_streak, z.daily_date AS last_solved_date, p.time_zone, p.last_seen_at, ${resultColumns("r")}
         FROM players p ${LAST_SOLVED}
         LEFT JOIN daily_results r ON r.player_id = p.id AND r.puzzle_id = ?
        WHERE p.id = ? OR p.id IN (SELECT friend_id FROM friends WHERE player_id = ?)`,
    )
    .bind(puzzleId, me.id, me.id)
    .all<BoardRow>();
  return (results ?? []).map((r) => ({
    id: r.friend_code,
    name: r.name,
    avatar: r.avatar,
    me: r.friend_code === me.friend_code,
    lastSeen: r.last_seen_at ?? 0,
    streak: ownStreak(r, now),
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

/**
 * The streak board's candidates: every streak alive on some date somewhere (last solve on or after 2 days before
 * UTC's date), longest first. globalBoard keeps those alive on each player's own date (#91).
 */
async function readBoards(db: D1Database, puzzleId: string, now: number): Promise<Boards> {
  const utc = dayNumber(now);
  const key = `${puzzleId}:${utc}`;
  const hit = boardsCache.get(key);
  if (hit && Date.now() - hit.at < BOARDS_TTL_MS) return hit.boards;
  // The board's order is the daily_results_rank index's (db.ts RANK), so it reads ~BOARD_SIZE entries, in order.
  const shown = `r.puzzle_id = ? AND ${finished("r")} AND p.show_on_leaderboard = 1`;
  const [top, total, streaks] = await db.batch([
    db
      .prepare(
        `SELECT p.friend_code, p.name, p.avatar, ${resultColumns("r")}
           FROM daily_results r JOIN players p ON p.id = r.player_id
          WHERE ${shown}
          ORDER BY ${RANK.order("r")} LIMIT ${BOARD_SIZE}`,
      )
      .bind(puzzleId),
    db.prepare(`SELECT COUNT(*) AS n FROM daily_results r JOIN players p ON p.id = r.player_id WHERE ${shown}`).bind(puzzleId),
    db
      .prepare(
        `SELECT p.friend_code, p.name, p.avatar, p.cur_streak, p.best_streak, z.daily_date AS last_solved_date, p.time_zone
           FROM players p JOIN puzzles z ON z.id = p.last_solved_puzzle_id
          WHERE p.show_on_leaderboard = 1 AND p.cur_streak > 0 AND z.daily_date >= ?
          ORDER BY p.cur_streak DESC, z.daily_date DESC LIMIT ${BOARD_SIZE + STREAK_SLACK}`,
      )
      .bind(dayDate(utc - 2)),
  ]);
  const boards = { top: (top!.results ?? []) as BoardRow[], total: (total!.results?.[0] as { n: number } | undefined)?.n ?? 0, streaks: (streaks!.results ?? []) as BoardRow[] };
  setBounded(boardsCache, key, { at: Date.now(), boards }, 16);
  return boards;
}

/** My result and rank for one Daily, always read fresh (one query): null until I finish. Hidden players don't push me down. */
async function myRank(db: D1Database, puzzleId: string, me: Player): Promise<{ rank: number; today: TodayResult } | null> {
  const r = await db
    .prepare(
      `SELECT ${resultColumns("m")},
              (SELECT COUNT(*) FROM daily_results r JOIN players p ON p.id = r.player_id
                WHERE r.puzzle_id = m.puzzle_id AND ${finished("r")} AND p.show_on_leaderboard = 1 AND r.player_id != m.player_id
                  AND (${RANK.order("r")}) < (${RANK.order("m")})) AS better
         FROM daily_results m WHERE m.player_id = ? AND m.puzzle_id = ? AND ${finished("m")}`,
    )
    .bind(me.id, puzzleId)
    .first<{ guesses: number; solved: number; done: number; ms: number; better: number }>();
  return r ? { rank: r.better + 1, today: toResult(r) } : null;
}

/** Global ranking for the Daily of `day` (puzzle `puzzleId`): solved first, then fewest guesses, then fastest. Hidden players are left out. */
export async function globalBoard(db: D1Database, day: number, puzzleId: string, me: Player | null, now = Date.now()) {
  const [boards, mine] = await Promise.all([readBoards(db, puzzleId, now), me ? myRank(db, puzzleId, me) : null]);
  const streaks = boards.streaks.filter((r) => ownStreak(r, now) > 0).slice(0, BOARD_SIZE);
  return {
    day,
    total: boards.total,
    top: boards.top.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: r.avatar, me: r.friend_code === me?.friend_code, today: toResult(r) })),
    streaks: streaks.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: r.avatar, me: r.friend_code === me?.friend_code, streak: r.cur_streak, best: r.best_streak })),
    me: mine,
  };
}
