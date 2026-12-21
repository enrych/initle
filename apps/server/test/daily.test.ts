import { dayDate, wordTokens } from "@initle/core";
import { describe, expect, it } from "vitest";
import { type DailyGame, foundWords } from "../src/daily/game";
import { readGame, saveGuess } from "../src/daily/results-repo";
import { REPEAT_DAYS } from "../src/daily/schedule";
import { type DailyStatsRow, dailyStatsQuery, toDailyStats } from "../src/daily/stats";
import type { Player } from "../src/players/player";
import { dailyItem, db, makePlayer, setStreak } from "./helpers";

const win = (guesses = 1): DailyGame => ({ guesses, locked: [0], attempts: Array.from({ length: guesses }, () => ({ guess: "x", newlyLocked: 1 })), done: true, solved: true });
const loss: DailyGame = { guesses: 5, locked: [], attempts: Array.from({ length: 5 }, () => ({ guess: "x", newlyLocked: 0 })), done: true, solved: false };
const streakOf = async (id: number) =>
  db
    .prepare("SELECT p.cur_streak c, p.best_streak b, z.daily_date d FROM players p LEFT JOIN puzzles z ON z.id = p.last_solved_puzzle_id WHERE p.id = ?")
    .bind(id)
    .first<{ c: number; b: number; d: string | null }>();
const save = async (player: Player, day: number, from: DailyGame | null, to: DailyGame) => (await saveGuess(db, player, day, await dailyItem(day), from, to)).saved;

describe("Daily streaks (saveGuess)", () => {
  it("starts at 1, grows on consecutive days, restarts after a gap but keeps the best", async () => {
    const { player } = await makePlayer();
    await save(player, 10, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: dayDate(10) });
    await save(player, 11, null, win());
    await save(player, 12, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 3, b: 3, d: dayDate(12) });
    await save(player, 15, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 3, d: dayDate(15) });
  });

  it("resets the streak on a failed Daily", async () => {
    const { player } = await makePlayer();
    await save(player, 10, null, win());
    await save(player, 11, null, loss);
    expect(await streakOf(player.id)).toMatchObject({ c: 0, b: 1 });
  });

  it("counts a finish once, even if the same finish is sent twice", async () => {
    const { player } = await makePlayer();
    expect(await save(player, 10, null, win())).toBe(true);
    expect(await save(player, 10, null, win())).toBe(false);
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: dayDate(10) });
  });

  it("does not let a finished game be overwritten or an old day rewind the streak", async () => {
    const { player } = await makePlayer();
    await save(player, 10, null, win());
    await save(player, 9, null, win()); // an older day finished late
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: dayDate(10) });
    expect(await save(player, 10, win(), { ...loss, guesses: 2 })).toBe(false);
    expect((await readGame(db, player.id, 10, await dailyItem(10)))?.solved).toBe(true);
  });

  it("stores the outcome as solved_at or failed_at, never both", async () => {
    const { player } = await makePlayer();
    await save(player, 10, null, win(2));
    await save(player, 11, null, loss);
    const rows = await db.prepare("SELECT json_array_length(attempts) n, solved_at IS NOT NULL s, failed_at IS NOT NULL f FROM daily_results WHERE player_id = ? ORDER BY puzzle_id").bind(player.id).all();
    expect(rows.results.map((r) => [r.n, r.s, r.f]).sort()).toEqual([[2, 1, 0], [5, 0, 1]].sort());
  });
});

describe("Daily game state", () => {
  it("saves progress, recomputes the words found from the attempts, and refuses a stale write (double tap, second device)", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(20);
    const word = { text: item.text.split(/\s+/)[0]!, index: wordTokens(item.text)[0]!.index };
    expect(await readGame(db, player.id, 20, item)).toBeNull();
    const attempts = [{ guess: word.text, newlyLocked: 1 }];
    const one: DailyGame = { guesses: 1, locked: foundWords(item, attempts), attempts, done: false, solved: false };
    expect(one.locked).toContain(word.index);
    expect(await save(player, 20, null, one)).toBe(true);
    expect(await readGame(db, player.id, 20, item)).toMatchObject({ guesses: 1, locked: one.locked, done: false, solved: false });
    // Another request still thinks the game is at 0 guesses: it loses.
    expect(await save(player, 20, null, { ...one, attempts: [{ guess: "qqq", newlyLocked: 0 }] })).toBe(false);
    expect((await readGame(db, player.id, 20, item))?.attempts).toEqual(attempts);
    expect(await save(player, 20, one, { ...one, guesses: 2, attempts: [...attempts, { guess: "qqq", newlyLocked: 0 }] })).toBe(true);
  });

  it("reads a game from before the server kept guesses (blank attempts) as its count, with no words found", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(21);
    const blank = JSON.stringify([{ guess: "", newlyLocked: 0 }, { guess: "", newlyLocked: 0 }]);
    await db.prepare("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at, solved_at) VALUES (?, ?, ?, 1, 2)").bind(player.id, item.id, blank).run();
    expect(await readGame(db, player.id, 21, item)).toMatchObject({ guesses: 2, locked: [], done: true, solved: true });
  });
});

describe("a Daily that repeats an old puzzle (out of unused puzzles)", () => {
  it("starts a fresh game on its own date, keeps the streak running, and counts only its own date", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(40);
    expect(await save(player, 40, null, win(3))).toBe(true);
    const repeatDay = 40 + REPEAT_DAYS;
    await setStreak(player.id, 7, 7, repeatDay - 1);

    expect(await readGame(db, player.id, repeatDay, item)).toBeNull();
    expect((await saveGuess(db, player, repeatDay, item, null, win(1))).saved).toBe(true);
    expect(await readGame(db, player.id, repeatDay, item)).toMatchObject({ guesses: 1, solved: true });
    expect(await readGame(db, player.id, 40, item)).toMatchObject({ guesses: 3, solved: true });

    const streak = await db.prepare("SELECT cur_streak c, best_streak b, last_solved_date d FROM players WHERE id = ?").bind(player.id).first();
    expect(streak).toEqual({ c: 8, b: 8, d: dayDate(repeatDay) });
    const stats = toDailyStats((await dailyStatsQuery(db, dayDate(repeatDay)).all<DailyStatsRow>()).results);
    expect(stats.byStage[0]).toBe(1);
    expect(stats.byStage[2]).toBe(0);
  });
});

describe("writes of the previous Worker during a deploy (by puzzle only)", () => {
  it("get their date from the puzzle, and a second insert for the same game is ignored as before", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(50);
    const insert = "INSERT OR IGNORE INTO daily_results (player_id, puzzle_id, attempts, started_at) VALUES (?, ?, '[]', 1)";
    await db.prepare(insert).bind(player.id, item.id).run();
    await db.prepare(insert).bind(player.id, item.id).run();
    const rows = await db.prepare("SELECT daily_date FROM daily_results WHERE player_id = ?").bind(player.id).all();
    expect(rows.results).toEqual([{ daily_date: dayDate(50) }]);
    await db.prepare("UPDATE players SET last_solved_puzzle_id = ? WHERE id = ?").bind(item.id, player.id).run();
    expect(await db.prepare("SELECT last_solved_date d FROM players WHERE id = ?").bind(player.id).first()).toEqual({ d: dayDate(50) });
  });
});
