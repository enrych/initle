// The Daily's global board, and the names others found (#321), at 10,000 games of one date (#192, #272): a game's score is its count of daily_answers of
// live entities, counted per read, so the top reads every game of the date and its answers, off their indexes, never a
// scan of other dates; the cached board makes that a read every 10 s, not per view. Rows read, not time, is asserted:
// it is the same on any machine. The plans and costs are printed for the PR.
import { SECOND_MS, dateDay } from "@initle/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { forgetBoards, globalBoard } from "../src/daily/boards";
import { DAILY_BOARDS } from "../src/daily/boards-repo";
import { DAILY_GAMES } from "../src/daily/games-repo";
import { FAMOUS_MISSED_MAX } from "../src/names/famous-missed";
import type { Player } from "../src/players/player";
import { addEntity, aliasIdOf, countingDb, db, explain, orm, rowsRead, sqlOf } from "./helpers";
import { database } from "@initle/db/d1";

const GAMES = 10_000;
/** Entities under the Daily's initials: the best game names them all. */
const ENTITIES = 30;
const DATE = "2027-05-01";
const TODAY = dateDay(DATE);
const MIDNIGHT = Date.parse(`${DATE}T00:00:00Z`);
/** The made-up games' length: the column's default, the length of every game before #322. */
const GAME_SECONDS = 90;
/** Late in the day: every game started by midnight plus GAMES ms is over. */
const NOW = MIDNIGHT + GAME_SECONDS * SECOND_MS + GAMES;
const AT = { now: NOW, timeScale: 1 };
const FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Player ids of the made-up players: above any a test makes. */
const FIRST_ID = 5_000_000;
/** An index seek reads about an index entry and a row per row it yields. */
const READS_PER_ROW = 3;
/**
 * Scoring reads each game of the date once, and each of its answers and that answer's entity (is it still live?),
 * off their indexes: a little over two rows per answer.
 */
const READS_PER_SCORED_ROW = 2.5;

/**
 * The names others found read each answer of the date once, then a few rows per name found that date: its counts by
 * alias, their ranks, its entity, alias and class.
 */
const READS_PER_NAME_FOUND = 15;

/** The k-th game's score: falls with k, while its start rises, so the k-th game is k+1st on the board. */
const scoreOf = (k: number) => ENTITIES - Math.floor((k * ENTITIES) / GAMES);
/** The made-up player of the k-th game. */
const playerOf = (k: number) => ({ id: FIRST_ID + k, friend_code: `Q${[0, 1, 2, 3, 4].map((i) => FRIEND_CODE_ALPHABET[(k >> (5 * i)) & 31]).join("")}` }) as Player;

let answers = 0;

beforeAll(async () => {
  const named: [number, number][] = [];
  for (let k = 0; k < ENTITIES; k++) {
    const label = `Board B${"aeiou"[k % 5]}${"bcdfghjklmnp"[Math.floor(k / 5)]}`;
    const entityId = await addEntity(label, 1000);
    named.push([entityId, await aliasIdOf(entityId, label, "BB")]);
  }
  const codeChar = (i: number) => `substr('${FRIEND_CODE_ALPHABET}', ((k >> ${5 * i}) & 31) + 1, 1)`;
  const seq = `WITH RECURSIVE seq(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM seq WHERE k + 1 < ${GAMES})`;
  await db.batch([
    db.prepare("INSERT INTO dailies (daily_date, initials_id) SELECT ?, id FROM initials WHERE initials = 'BB'").bind(DATE),
    db.prepare(
      `${seq} INSERT INTO players (id, account_id, friend_code, name, created_at, last_seen_at)
       SELECT ${FIRST_ID} + k, printf('%036d', k), 'Q' || ${[0, 1, 2, 3, 4].map(codeChar).join(" || ")}, 'Player ' || k, 0, 0 FROM seq`,
    ),
    db.prepare(`${seq} INSERT INTO daily_games (player_id, daily_date, started_at) SELECT ${FIRST_ID} + k, ?, ${MIDNIGHT} + k FROM seq`).bind(DATE),
    db
      .prepare(
        `${seq} INSERT INTO daily_answers (player_id, daily_date, entity_id, alias_id, entry, created_at)
         SELECT ${FIRST_ID} + k, ?1, e.value ->> 0, e.value ->> 1, 'entry', ${MIDNIGHT} + k FROM seq JOIN json_each(?2) e
         WHERE e.key < ${ENTITIES} - (k * ${ENTITIES}) / ${GAMES}`,
      )
      .bind(DATE, JSON.stringify(named)),
  ]);
  answers = (await db.prepare("SELECT COUNT(*) AS n FROM daily_answers WHERE daily_date = ?").bind(DATE).first<{ n: number }>())!.n;
});

describe(`the Daily's global board at ${GAMES.toLocaleString("en")} games`, () => {
  it("scores the date's games off their indexes: each game and answer of the date read about once", async () => {
    const queries = {
      top: DAILY_BOARDS.top(orm, DATE, AT),
      total: DAILY_BOARDS.total(orm, DATE, AT),
      placeAt5000: DAILY_BOARDS.myPlace(orm, DATE, AT, FIRST_ID + 4_999),
    };
    const costs: Record<string, { rowsRead: number; plan: string }> = {};
    for (const [name, query] of Object.entries(queries)) costs[name] = { rowsRead: await rowsRead(query), plan: (await explain(sqlOf(query))).join("; ") };
    console.log(`Daily board at ${GAMES} games, ${answers} answers:\n${Object.entries(costs).map(([name, cost]) => `  ${name}: ${cost.rowsRead} rows read; ${cost.plan}`).join("\n")}`);

    for (const cost of Object.values(costs)) expect(cost.plan).toMatch(/SEARCH g USING (COVERING )?INDEX daily_games_daily_date \(daily_date=\?\)|SEARCH daily_games USING (COVERING )?INDEX daily_games_daily_date \(daily_date=\?\)/);
    for (const name of ["top", "placeAt5000"]) {
      expect(costs[name]!.plan).toMatch(/SEARCH a USING (COVERING )?INDEX sqlite_autoindex_daily_answers_1 \(player_id=\? AND daily_date=\?\)|SEARCH a USING PRIMARY KEY \(player_id=\? AND daily_date=\?\)/);
      expect(costs[name]!.rowsRead).toBeLessThanOrEqual(READS_PER_SCORED_ROW * (GAMES + answers));
    }
    expect(costs.total!.rowsRead).toBeLessThanOrEqual(GAMES + READS_PER_ROW);
  });

  it("reads the streak board's candidates from the games of the last days, then each candidate's games by player", async () => {
    const plan = (await explain(sqlOf(DAILY_BOARDS.streakCandidates(orm, TODAY)))).join("; ");
    console.log(`Streak candidates: ${plan}`);
    expect(plan).toMatch(/USING (COVERING )?INDEX daily_games_daily_date \(daily_date>\?\)/);
    expect(plan).not.toMatch(/SCAN daily_games\b/);
  });

  it("serves a view from the cached board: a place in the top costs no read, and the top is read again only after 10 s", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    forgetBoards();
    const { db: counted, trips } = countingDb(db);
    const boardsEnv = { DB: counted } as Env;
    const first = await globalBoard(boardsEnv, playerOf(4_999), TODAY, NOW);
    expect(first).toMatchObject({ total: GAMES, me: { rank: 5_000, score: scoreOf(4_999) } });
    const cold = { ...trips };

    const inTop = await globalBoard(boardsEnv, playerOf(9), TODAY, NOW);
    expect(inTop.me).toEqual({ rank: 10, score: scoreOf(9) });
    expect(trips.rowsRead).toBe(cold.rowsRead);

    vi.setSystemTime(NOW + 11_000);
    const before = trips.rowsRead;
    expect((await globalBoard(boardsEnv, playerOf(9), TODAY, NOW + 11_000)).total).toBe(GAMES);
    const refresh = trips.rowsRead - before;
    console.log(`Daily board views at ${GAMES} games: cold (place 5000) ${cold.rowsRead} rows read; a place in the top 0; the top again after 10 s ${refresh}`);
    expect(refresh).toBeLessThanOrEqual(READS_PER_SCORED_ROW * (GAMES + answers) + GAMES + READS_PER_ROW);
    vi.useRealTimers();
  });
});

describe(`the names others found at ${GAMES.toLocaleString("en")} games`, () => {
  it("reads the date's answers off their index, each once, in one trip", async () => {
    const statements: string[] = [];
    const recording = { prepare: (query: string) => (statements.push(query), db.prepare(query)), batch: db.batch.bind(db) } as unknown as D1Database;
    const { db: counted, trips } = countingDb(recording);
    const listed = await DAILY_GAMES.othersFound(database(counted), { playerId: FIRST_ID + GAMES - 1, day: TODAY }, FAMOUS_MISSED_MAX);
    const plan = (await explain(statements[0]!)).join("; ");
    console.log(`Names others found at ${GAMES} games, ${answers} answers: ${trips.rowsRead} rows read; ${plan}`);

    expect(listed).toHaveLength(FAMOUS_MISSED_MAX);
    const counts = listed.map((name) => name.foundBy);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(trips.n).toBe(1);
    expect(plan).toMatch(/USING COVERING INDEX daily_answers_daily_date \(daily_date=\?\)/);
    expect(plan).not.toMatch(/SCAN daily_answers\b/);
    expect(trips.rowsRead).toBeLessThanOrEqual(answers + READS_PER_NAME_FOUND * ENTITIES);
  });
});
