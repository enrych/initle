// The Daily's global board at 10,000 finished games of one date (#192): each of its reads seeks the board's index,
// a player's place costs about the games ahead of theirs, and the day's total is read once in a while, not per view.
// Rows read, not time, is asserted: it is the same on any machine. The plans and costs are printed for the PR.
import { dateDay } from "@initle/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { forgetBoards, globalBoard } from "../src/daily/boards";
import { DAILY_BOARDS } from "../src/daily/boards-repo";
import type { Player } from "../src/players/player";
import { countingDb, db, explain, orm, rowsRead, sqlOf } from "./helpers";

const GAMES = 10_000;
const DATE = "2027-05-01";
const TODAY = dateDay(DATE);
const TODAY_AT = Date.parse(`${DATE}T12:00:00Z`);
const FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Player ids of the made-up players: above any a test makes. */
const FIRST_ID = 5_000_000;
/** An index seek reads about an index entry and a row per row it yields: a scan of the date reads 10,000 or more. */
const READS_PER_ROW = 3;

/** The made-up player of the k-th game: rank k+1 on the board (names_found falls, started_at rises, with k). */
const playerOf = (k: number) => ({ id: FIRST_ID + k, friend_code: `Q${[0, 1, 2, 3, 4].map((i) => FRIEND_CODE_ALPHABET[(k >> (5 * i)) & 31]).join("")}` }) as Player;

beforeAll(async () => {
  const codeChar = (i: number) => `substr('${FRIEND_CODE_ALPHABET}', ((k >> ${5 * i}) & 31) + 1, 1)`;
  const seq = `WITH RECURSIVE seq(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM seq WHERE k + 1 < ${GAMES})`;
  await db.batch([
    db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, 'BB') ON CONFLICT DO NOTHING").bind(DATE),
    db.prepare(
      `${seq} INSERT INTO players (id, account_id, friend_code, name, avatar, created_at, last_seen_at)
       SELECT ${FIRST_ID} + k, printf('%036d', k), 'Q' || ${[0, 1, 2, 3, 4].map(codeChar).join(" || ")}, 'Player ' || k, 'fox', 0, 0 FROM seq`,
    ),
    db.prepare(
      `${seq} INSERT INTO daily_games (player_id, daily_date, started_at, ended_at, names_found)
       SELECT ${FIRST_ID} + k, ?, ${TODAY_AT} - ${GAMES} + k, ${TODAY_AT}, ${GAMES} - k FROM seq`,
    ).bind(DATE),
  ]);
});

describe(`the Daily's global board at ${GAMES.toLocaleString("en")} finished games`, () => {
  it("reads its top and a player's place off the board's index, each about the rows it yields", async () => {
    const queries = {
      top: DAILY_BOARDS.top(orm, DATE),
      total: DAILY_BOARDS.total(orm, DATE),
      placeAt100: DAILY_BOARDS.myPlace(orm, DATE, FIRST_ID + 99),
      placeAt5000: DAILY_BOARDS.myPlace(orm, DATE, FIRST_ID + 4_999),
    };
    const costs: Record<string, { rowsRead: number; plan: string }> = {};
    for (const [name, query] of Object.entries(queries)) costs[name] = { rowsRead: await rowsRead(query), plan: (await explain(sqlOf(query))).join("; ") };
    console.log(`Daily board at ${GAMES} games:\n${Object.entries(costs).map(([name, cost]) => `  ${name}: ${cost.rowsRead} rows read; ${cost.plan}`).join("\n")}`);

    for (const cost of Object.values(costs)) expect(cost.plan).toMatch(/USING (COVERING )?INDEX daily_games_board/);
    expect(costs.top!.rowsRead).toBeLessThanOrEqual(50 * READS_PER_ROW);
    expect(costs.placeAt100!.rowsRead).toBeLessThanOrEqual(100 * READS_PER_ROW);
    expect(costs.placeAt5000!.rowsRead).toBeLessThanOrEqual(5_000 * READS_PER_ROW);
  });

  it("reads the streak board's candidates off players_current_streak: only players with a streak, never a scan", async () => {
    const plan = (await explain(sqlOf(DAILY_BOARDS.streakCandidates(orm, TODAY)))).join("; ");
    expect(plan).toMatch(/SEARCH p USING INDEX players_current_streak \(current_streak>\?\)/);
    expect(plan).not.toMatch(/SCAN p/);
  });

  it("serves a view from the cached boards: the total stays for minutes, a place in the top costs no read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY_AT);
    forgetBoards();
    const { db: counted, trips } = countingDb(db);
    const first = await globalBoard(counted, playerOf(4_999), TODAY);
    expect(first).toMatchObject({ total: GAMES, me: { rank: 5_000, found: GAMES - 4_999 } });
    const cold = { ...trips };

    const inTop = await globalBoard(counted, playerOf(9), TODAY);
    expect(inTop.me).toEqual({ rank: 10, found: GAMES - 9 });
    expect(trips.rowsRead).toBe(cold.rowsRead);

    // Past the top's 10 s: the top and the streaks are read again, the day's total isn't.
    vi.setSystemTime(TODAY_AT + 11_000);
    const before = trips.rowsRead;
    expect((await globalBoard(counted, playerOf(9), TODAY)).total).toBe(GAMES);
    const refresh = trips.rowsRead - before;
    console.log(`Daily board views at ${GAMES} games: cold (place 5000) ${cold.rowsRead} rows read; a place in the top 0; the top again after 10 s ${refresh}`);
    expect(refresh).toBeLessThan(GAMES);
    vi.useRealTimers();
  });
});
