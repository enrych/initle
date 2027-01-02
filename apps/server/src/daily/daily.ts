// The Daily: a date's initials, the same for everyone, and one attempt per player per date against a clock the server
// keeps. A player's game is a daily_games row: it counts for their streak from the moment it starts, entries count by
// when the server received them until its clock runs out, and its score is the entities it named.
import { type DailyEntryRequest, type DailyGame, type DailyReportRequest, type DailyResult, type DailyToday, dayDate, type EntryResult, type FoundByOthers, type FoundEntity, type NamedEntity, SECOND_MS, RETIRED_STUCK_HINT, phaseClock } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { type CreditAnswer, TOO_LATE, answerEntry, signNamedReceipt } from "../names/entry-answer";
import { ENTITY_QUERIES } from "../names/entity-queries";
import { checkEntry } from "../names/entry-check";
import { type EntryPlace, dailyGame } from "../names/entry-receipt";
import { reportEntry } from "../names/entry-reports";
import { type BackgroundWork, warmTypoCandidates } from "../names/typo-candidates";
import { FAMOUS_MISSED_MAX, famousMissed } from "../names/famous-missed";
import { dailySecondsOn, loadGameSettings } from "../names/game-settings";
import { findOrDrawDaily } from "../names/initials-draw";
import { loadStuckHintShownWithMsLeft } from "../names/stuck-hint";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { UTC_ZONE } from "../platform/time-zones";
import type { Player } from "../players/player";
import { saveZone } from "../players/time-zone-change";
import { DAILY_GAMES, type GameKey } from "./games-repo";
import { liveStreak, loadStreak } from "./streak";

type DailyEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/** Who plays, their zone after this request (time-zone-change.ts), which decides their today, and the number of its Daily. */
export type DailyPlayer = { player: Player; zone: string | null; today: number };

/** A game the player started, as the use cases read it: `endsAt` is when its entries stop counting. */
type StartedGame = { key: GameKey; initials: string; startedAt: number; endsAt: number };

/** A game as daily_games keeps it: when it started, and how many seconds it lasts. */
type GameStart = { started_at: number; seconds: number };

/**
 * The Daily of the player's today, as it stands for them at `now`. Its initials are drawn if the date has none yet, and
 * their spellings warmed on `background` for its misses.
 */
export async function loadDailyToday(env: DailyEnv, background: BackgroundWork, todays: DailyPlayer, now: number): Promise<DailyToday> {
  const secret = requireDailySecret(env);
  const key = todaysGameKey(todays);
  const initials = await findOrDrawDaily(env.DB, dayDate(key.day));
  if (initials === null) return { status: "not_ready", day: key.day };
  warmTypoCandidates(env.DB, initials, background);
  const orm = database(env.DB);
  const [game] = await DAILY_GAMES.startedAt(orm, key);
  if (!game) return { status: "not_started", day: key.day, seconds: await loadDailySeconds(orm, key) };
  return describeGame(env, secret, startedGameOf(env, key, initials, game), now);
}

/**
 * Starts the Daily of the player's today, or answers the game already started (the clock is never restarted). The
 * clock starts once the Daily is read, as Solo's does once its initials are drawn: the server's own reads aren't taken
 * from the player's time. The zone that decided the date is stored with the start (UTC for a player who never named
 * one), and the game starts only if it is the player's zone then: a request in another zone at once changes neither.
 */
export async function startDailyGame(env: DailyEnv, background: BackgroundWork, todays: DailyPlayer): Promise<DailyToday> {
  const secret = requireDailySecret(env);
  const orm = database(env.DB);
  const key = todaysGameKey(todays);
  const initials = await findOrDrawDaily(env.DB, dayDate(key.day));
  if (initials === null) return { status: "not_ready", day: key.day };
  warmTypoCandidates(env.DB, initials, background);
  const seconds = await loadDailySeconds(orm, key);
  const startedAt = Date.now();
  const zone = todays.zone ?? UTC_ZONE;
  const [, , [game]] = await orm.batch([saveZone(orm, key.playerId, todays.player.time_zone, zone), DAILY_GAMES.start(orm, key, zone, startedAt, seconds), DAILY_GAMES.startedAt(orm, key)]);
  if (!game) return { status: "not_started", day: key.day, seconds };
  return describeGame(env, secret, startedGameOf(env, key, initials, game), startedAt);
}

/**
 * The player's game of the key's day as it stands at `now`: being played, or over with its result. A game that crossed
 * the player's midnight is read here once over, as their today has moved on to the next Daily.
 */
export async function loadDailyGame(env: DailyEnv, key: GameKey, now: number): Promise<DailyToday> {
  const secret = requireDailySecret(env);
  const game = await requireGame(env, database(env.DB), key);
  return describeGame(env, secret, game, now);
}

/**
 * What a shared result shows of a game: its Daily, how many initials it has (never which: whoever sees it may not have
 * played yet), how many names it found and the player's streak. Never a name.
 */
export type SharedDailyResult = { day: number; initialsCount: number; count: number; streak: number };

/** The player's game of the key's day as its shared result shows it: a 404 until it is over at `now`. */
export async function loadSharedResult(env: DailyEnv, key: GameKey, now: number): Promise<SharedDailyResult> {
  const orm = database(env.DB);
  const game = await requireGame(env, orm, key);
  if (now < game.endsAt) throw new HttpError(404, "That Daily isn't over.");
  const [[counted], streak] = await Promise.all([DAILY_GAMES.answerCount(orm, key), loadStreak(orm, key.playerId)]);
  return { day: key.day, initialsCount: [...game.initials].length, count: counted!.n, streak: liveStreak(streak, key.day) };
}

/** What became of one entry to the player's game of `request.day`, received at `receivedAt`: it counts only while the game's clock runs. */
export async function checkDailyEntry(env: DailyEnv, background: BackgroundWork, player: Player, request: DailyEntryRequest, receivedAt: number): Promise<EntryResult> {
  const secret = requireDailySecret(env);
  const orm = database(env.DB);
  const game = await requireGame(env, orm, { playerId: player.id, day: request.day });
  if (receivedAt >= game.endsAt) return TOO_LATE;
  const entry = { ...placeOf(game), text: request.text };
  const check = await checkEntry(env.DB, entry, background);
  return answerEntry(secret, entry, check, creditAnswerTo(orm, game.key, request.text, receivedAt));
}

/** A report from the reveal of the player's game of `request.day`, made at `now`. */
export async function reportDailyEntry(env: DailyEnv, player: Player, request: DailyReportRequest, now: number): Promise<void> {
  const secret = requireDailySecret(env);
  const game = await requireGame(env, database(env.DB), { playerId: player.id, day: request.day });
  await reportEntry(env.DB, secret, { receipt: request.receipt, place: placeOf(game), endsAt: game.endsAt }, now);
}

const todaysGameKey = ({ player, today }: DailyPlayer): GameKey => ({ playerId: player.id, day: today });

/** How long a game of the key's Daily started now lasts, by the settings as they are now. */
const loadDailySeconds = async (orm: Database, key: GameKey) => dailySecondsOn(await loadGameSettings(orm), dayDate(key.day));

/** The secret that signs a reveal's receipts: a use case asks for it first, so nothing starts that couldn't be revealed. */
const requireDailySecret = (env: DailyEnv) => requireSigningSecret(env, "PROGRESS_SECRET", "The Daily");

/**
 * The game as the player sees it at `now` (the server's time, which the page sets its clock by): being played, or over
 * once its clock has run out, with its result.
 */
async function describeGame(env: DailyEnv, secret: string, game: StartedGame, now: number): Promise<DailyToday> {
  const orm = database(env.DB);
  if (now < game.endsAt) {
    const clock = phaseClock(timeScale(env));
    const [answers, stuckHintShownWithMsLeft] = await Promise.all([DAILY_GAMES.answers(orm, game.key), loadStuckHintShownWithMsLeft(orm, game.endsAt - game.startedAt, clock)]);
    return { status: "playing", game: await buildPlayingGame(secret, game, answers, stuckHintShownWithMsLeft), serverNow: now };
  }
  const [answers, streak] = await Promise.all([DAILY_GAMES.answers(orm, game.key), loadStreak(orm, game.key.playerId)]);
  const result = await buildResult(env.DB, secret, game, answers, { streak: liveStreak(streak, game.key.day), best: streak.best });
  return { status: "ended", result };
}

/** The player's game of the key's day, or a 404 when they haven't started it. */
async function requireGame(env: DailyEnv, orm: Database, key: GameKey): Promise<StartedGame> {
  const [row] = await DAILY_GAMES.withDaily(orm, key);
  if (!row || row.started_at === null || row.seconds === null) throw new HttpError(404, "That Daily isn't started.");
  return startedGameOf(env, key, row.initials, { started_at: row.started_at, seconds: row.seconds });
}

/** The game as it started: its own length, on a clock that runs at the Worker's time scale. */
function startedGameOf(env: DailyEnv, key: GameKey, initials: string, start: GameStart): StartedGame {
  return { key, initials, startedAt: start.started_at, endsAt: phaseClock(timeScale(env)).after(start.started_at, start.seconds * SECOND_MS) };
}

/** Credits an entity named by `text` at `at` to the game, and counts the find by its alias in the same write: once per game. */
function creditAnswerTo(orm: Database, key: GameKey, text: string, at: number): CreditAnswer {
  return async ({ entityId, aliasId }) => {
    const [added] = await orm.batch([DAILY_GAMES.addAnswer(orm, key, { entityId, aliasId, entry: text }, at), ENTITY_QUERIES.addFindIfRecorded(orm, aliasId)]);
    return added.length > 0 ? "counted" : "already-found";
  };
}

const placeOf = (game: StartedGame): EntryPlace => ({ game: dailyGame(game.key.day, game.key.playerId), initials: game.initials });

type SavedAnswer = NamedEntity & { entry: string };

async function buildPlayingGame(secret: string, game: StartedGame, answers: SavedAnswer[], stuckHintShownWithMsLeft: number): Promise<DailyGame> {
  const found = await withReceipts(secret, game, answers);
  return { day: game.key.day, initials: game.initials, startedAt: game.startedAt, endsAt: game.endsAt, found, stuckHintShownWithMsLeft, ...RETIRED_STUCK_HINT };
}

async function buildResult(db: D1Database, secret: string, game: StartedGame, answers: SavedAnswer[], streak: Pick<DailyResult, "streak" | "best">): Promise<DailyResult> {
  const [found, othersFound, famous] = await Promise.all([
    withReceipts(secret, game, answers),
    DAILY_GAMES.othersFound(database(db), game.key, FAMOUS_MISSED_MAX),
    famousMissed(db, placeOf(game), answers.map((answer) => answer.entityId)),
  ]);
  return { day: game.key.day, initials: game.initials, found, othersFound, missed: famousBesides(famous, othersFound), ...streak };
}

/** The famous missed names not already listed as found by others, so both lists together are FAMOUS_MISSED_MAX at most. */
function famousBesides(famous: NamedEntity[], othersFound: FoundByOthers[]): NamedEntity[] {
  const listed = new Set(othersFound.map((name) => name.entityId));
  const unlisted = famous.filter((name) => !listed.has(name.entityId));
  return unlisted.slice(0, FAMOUS_MISSED_MAX - othersFound.length);
}

/** Each entity named with the receipt that reports it as one that shouldn't count, for the text the player typed. */
function withReceipts(secret: string, game: StartedGame, answers: SavedAnswer[]): Promise<FoundEntity[]> {
  const place = placeOf(game);
  return Promise.all(
    answers.map(async ({ entry, ...named }) => ({ ...named, receipt: await signNamedReceipt(secret, { ...place, text: entry }, named.entityId) })),
  );
}
