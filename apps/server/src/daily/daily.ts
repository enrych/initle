// The Daily: a date's initials, the same for everyone, and one attempt per player per date against a clock the server
// keeps. A player's game is a daily_games row: entries count by when the server received them, each name once, and
// ending the game counts its date for the player's streak, in the same batch.
import {
  DAILY_LENGTH_MS,
  type DailyEntryRequest,
  type DailyGame,
  type DailyReportRequest,
  type DailyResult,
  type DailyToday,
  dateDay,
  EntryReportKind,
  type EntryResult,
  type FoundName,
  type IndexedName,
  phaseClock,
} from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { type CreditFind, TOO_LATE, answerEntry } from "../names/entry-answer";
import { checkEntry } from "../names/entry-check";
import { type EntryPlace, dailyGame, signReceipt } from "../names/entry-receipt";
import { reportEntry } from "../names/entry-reports";
import { famousMissed } from "../names/famous-missed";
import { type TypedFind, spellNamesFound } from "../names/found-names";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type Player, liveStreak } from "../players/player";
import { type PlayerZones, saveZones } from "../players/time-zone-change";
import { UTC_ZONE } from "../platform/time-zones";
import { DAILY_GAMES, type GameKey } from "./games-repo";
import { STREAKS, streakAfterPlaying } from "./streak";

type DailyEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/** Left games one hourly run ends at most: more than an hour's worth at any size we plan for; the next run takes the rest. */
const LEFT_GAMES_PER_RUN = 2_000;
/** Left games ended per D1 batch: two statements each. */
const LEFT_GAMES_PER_BATCH = 50;

/** Who plays, their zones after this request (time-zone-change.ts: the stored one decides their today), and the number of its Daily. */
export type DailyPlayer = { player: Player; zones: PlayerZones; today: number };

/** A game the player started, as the use cases read it: `endsAt` is when its entries stop counting. */
type StartedGame = { key: GameKey; initials: string; startedAt: number; endsAt: number; endedAt: number | null };

/** The row DAILY_GAMES.withDaily reads, when the date has a Daily. */
type DailyWithGameRow = { initials: string; started_at: number | null; ended_at: number | null };

/** The Daily of the player's today, as it stands for them at `now`; nothing is started or changed. */
export async function loadDailyToday(env: DailyEnv, todays: DailyPlayer, now: number): Promise<DailyToday> {
  const secret = requireDailySecret(env);
  const [row] = await DAILY_GAMES.withDaily(database(env.DB), todaysGameKey(todays));
  return describeToday(env, secret, todays, row, now);
}

/**
 * Starts the Daily of the player's today, asked for at `receivedAt`, or answers the game already started (the clock is
 * never restarted) or ended. The clock starts once the Daily is read, as Solo's does once its initials are drawn: the
 * server's own reads aren't taken from the player's time. The zone that decided the date is stored with the start (UTC for a player who
 * never named one), and the game starts only if it is the player's zone then: a request in another zone at once
 * changes neither. Yesterday's game, if the player left it before it ended, ends first: having played it keeps
 * the streak. Without the secret to sign its receipts, no game starts.
 */
export async function startDailyGame(env: DailyEnv, todays: DailyPlayer, receivedAt: number): Promise<DailyToday> {
  const secret = requireDailySecret(env);
  const orm = database(env.DB);
  const key = todaysGameKey(todays);
  const yesterday = { ...key, day: key.day - 1 };
  const [[daily], leftYesterday] = await orm.batch([DAILY_GAMES.withDaily(orm, key), DAILY_GAMES.unfinished(orm, yesterday)]);
  if (!daily) return { status: "not_ready", day: key.day };
  if (leftYesterday.length > 0) await orm.batch(endGameStatements(orm, yesterday, receivedAt));
  const zones = zonesPinned(todays.zones);
  const startedAt = Date.now();
  const [, , [row]] = await orm.batch([saveZones(orm, key.playerId, todays.player, zones), DAILY_GAMES.start(orm, key, zones.time_zone, startedAt), DAILY_GAMES.withDaily(orm, key)]);
  return describeToday(env, secret, todays, row, startedAt);
}

/** What became of one entry to the player's game of `request.day`, received at `receivedAt`: it counts only while the game's clock runs. */
export async function checkDailyEntry(env: DailyEnv, player: Player, request: DailyEntryRequest, receivedAt: number): Promise<EntryResult> {
  const secret = requireDailySecret(env);
  const orm = database(env.DB);
  const game = await requireGame(env, orm, { playerId: player.id, day: request.day });
  if (!isTakingEntries(game, receivedAt)) return TOO_LATE;
  const entry = { ...placeOf(game), text: request.text };
  const check = await checkEntry(env.DB, entry, receivedAt);
  return answerEntry(secret, entry, check, creditFindTo(orm, game.key, request.text, receivedAt));
}

/**
 * Ends the player's game of `day` at `now` and counts the date for their streak; then its result. The page asks when
 * its clock runs out, which can be a moment before the server's: an ended game takes no more entries, so its reveal
 * never lists a name that could still count. Asked again, it ends nothing more and answers the same result.
 */
export async function finishDailyGame(env: DailyEnv, { player, today }: DailyPlayer, day: number, now: number): Promise<DailyResult> {
  const secret = requireDailySecret(env);
  const orm = database(env.DB);
  const game = await requireGame(env, orm, { playerId: player.id, day });
  const [, , finds, [streak]] = await orm.batch([...endGameStatements(orm, game.key, now), DAILY_GAMES.finds(orm, game.key), STREAKS.of(orm, player.id)]);
  return buildResult(env.DB, secret, game, finds, { streak: liveStreak(streak!, today), best: streak!.best_streak });
}

/** A report from the reveal of the player's game of `request.day`, made at `now`. */
export async function reportDailyEntry(env: DailyEnv, player: Player, request: DailyReportRequest, now: number): Promise<void> {
  const secret = requireDailySecret(env);
  const game = await requireGame(env, database(env.DB), { playerId: player.id, day: request.day });
  await reportEntry(env.DB, secret, { receipt: request.receipt, place: placeOf(game), endsAt: closedAt(game) }, now);
}

/** The zones as a start stores them: a player who never named a zone plays on UTC's dates, from then on too. */
const zonesPinned = (zones: PlayerZones): PlayerZones => ({ ...zones, time_zone: zones.time_zone ?? UTC_ZONE });

/**
 * The hourly job: ends the games left running whose clock ran out by `at`, each at its clock's end, so its date counts
 * for the player's streak (no "streak at risk" for a player who played and walked away) and it reaches the boards.
 */
export async function endLeftGames(env: Pick<Env, "DB" | "TEST_TIME_SCALE">, at: number): Promise<number> {
  const orm = database(env.DB);
  const clock = phaseClock(timeScale(env));
  const left = await DAILY_GAMES.leftRunning(orm, at - clock.length(DAILY_LENGTH_MS), LEFT_GAMES_PER_RUN);
  for (let from = 0; from < left.length; from += LEFT_GAMES_PER_BATCH) {
    const [first, ...rest] = left.slice(from, from + LEFT_GAMES_PER_BATCH).flatMap((game) => endGameStatements(orm, keyOf(game), clock.after(game.started_at, DAILY_LENGTH_MS)));
    await orm.batch([first!, ...rest]);
  }
  return left.length;
}

const keyOf = (game: { player_id: number; daily_date: string }): GameKey => ({ playerId: game.player_id, day: dateDay(game.daily_date) });

const todaysGameKey = ({ player, today }: DailyPlayer): GameKey => ({ playerId: player.id, day: today });

/** The secret that signs a reveal's receipts: a use case asks for it first, so nothing starts or ends that couldn't be revealed. */
const requireDailySecret = (env: DailyEnv) => requireSigningSecret(env, "PROGRESS_SECRET", "The Daily");

/**
 * Today's Daily as the player sees it at `now`: not ready, not started, being played (with `now` as the server's
 * time, which the page sets its clock by), or ended with its result.
 */
async function describeToday(env: DailyEnv, secret: string, { player, today }: DailyPlayer, row: DailyWithGameRow | undefined, now: number): Promise<DailyToday> {
  if (!row) return { status: "not_ready", day: today };
  const game = startedGameOf(env, { playerId: player.id, day: today }, row);
  if (!game) return { status: "not_started", day: today };
  const finds = await DAILY_GAMES.finds(database(env.DB), game.key);
  if (game.endedAt === null) return { status: "playing", game: await buildPlayingGame(env.DB, secret, game, finds), serverNow: now };
  return { status: "ended", result: await buildResult(env.DB, secret, game, finds, { streak: liveStreak(player, today), best: player.best_streak }) };
}

/** The player's game of the key's day, or a 404 when they haven't started it. */
async function requireGame(env: DailyEnv, orm: Database, key: GameKey): Promise<StartedGame> {
  const [row] = await DAILY_GAMES.withDaily(orm, key);
  const game = row ? startedGameOf(env, key, row) : null;
  if (!game) throw new HttpError(404, "That Daily isn't started.");
  return game;
}

/** The game in the row, or null when the player hasn't started it. Its clock runs at the Worker's time scale. */
function startedGameOf(env: DailyEnv, key: GameKey, row: DailyWithGameRow): StartedGame | null {
  if (row.started_at === null) return null;
  const endsAt = phaseClock(timeScale(env)).after(row.started_at, DAILY_LENGTH_MS);
  return { key, initials: row.initials, startedAt: row.started_at, endsAt, endedAt: row.ended_at };
}

/** Credits a name found by `text` at `at` to the game: it counts once, and not once the game has ended. */
function creditFindTo(orm: Database, key: GameKey, text: string, at: number): CreditFind {
  return async ({ nameId }) => ((await DAILY_GAMES.addFind(orm, key, { nameId, text }, at)).length > 0 ? "counted" : "already-found");
}

/** An ended game takes no entries, even inside its time: its count is settled. */
const isTakingEntries = (game: StartedGame, receivedAt: number) => game.endedAt === null && receivedAt < game.endsAt;

const placeOf = (game: StartedGame): EntryPlace => ({ game: dailyGame(game.key.day, game.key.playerId), initials: game.initials });

/** When the game stopped taking entries: its clock ran out, or it was ended a moment before. */
const closedAt = (game: StartedGame) => Math.min(game.endsAt, game.endedAt ?? game.endsAt);

/** Ending a game: once, and its date counted for the streak only by the batch that ends it (streakAfterPlaying). */
function endGameStatements(orm: Database, key: GameKey, now: number) {
  return [DAILY_GAMES.end(orm, key, now), streakAfterPlaying(orm, key.playerId, key.day, now)] as const;
}

async function buildPlayingGame(db: D1Database, secret: string, game: StartedGame, finds: TypedFind[]): Promise<DailyGame> {
  const found = await spellNamesFound(db, game.initials, finds);
  return { day: game.key.day, initials: game.initials, startedAt: game.startedAt, endsAt: game.endsAt, found: await withReceipts(secret, placeOf(game), found) };
}

async function buildResult(db: D1Database, secret: string, game: StartedGame, finds: TypedFind[], streak: Pick<DailyResult, "streak" | "best">): Promise<DailyResult> {
  const [found, missed] = await Promise.all([
    spellNamesFound(db, game.initials, finds),
    famousMissed(db, game.initials, finds.map((find) => find.nameId)),
  ]);
  return { day: game.key.day, initials: game.initials, found: await withReceipts(secret, placeOf(game), found), missed, ...streak };
}

/**
 * Each name found with the receipt that reports it as one that shouldn't count: the one its live answer carried, for
 * the text the player typed (answerEntry).
 */
async function withReceipts(secret: string, place: EntryPlace, found: (IndexedName & TypedFind)[]): Promise<FoundName[]> {
  const kind = EntryReportKind.SHOULD_NOT_COUNT;
  return Promise.all(
    found.map(async ({ nameId, name, spelling, text }) => ({ nameId, name, spelling, receipt: await signReceipt(secret, { ...place, text: text ?? name, kind }) })),
  );
}
