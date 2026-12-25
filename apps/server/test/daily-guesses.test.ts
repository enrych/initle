// A Daily game's guesses, one row each in daily_guesses, and the count on its daily_results row (migration 0027).
import { dayDate } from "@initle/core";
import { type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FRESH_GAME, playGuess } from "../src/daily/game";
import { readGame, saveGuess } from "../src/daily/results-repo";
import { dailyItem, db, makePlayer } from "./helpers";

const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const backfill = migrations.find((m) => m.name.startsWith("0027_"))!.queries.find((q) => q.includes("SET attempts = attempts"))!;

const guessesOf = async (playerId: number, day: number) =>
  (
    await db
      .prepare("SELECT guess_number n, guess, words_found w FROM daily_guesses WHERE player_id = ? AND daily_date = ? ORDER BY guess_number")
      .bind(playerId, dayDate(day))
      .all()
  ).results;
const countOf = async (playerId: number, day: number) =>
  (await db.prepare("SELECT guesses n FROM daily_results WHERE player_id = ? AND daily_date = ?").bind(playerId, dayDate(day)).first<{ n: number }>())?.n;
const attemptsOf = async (playerId: number, day: number) =>
  JSON.parse((await db.prepare("SELECT attempts a FROM daily_results WHERE player_id = ? AND daily_date = ?").bind(playerId, dayDate(day)).first<{ a: string }>())!.a);

/** A game as the migration finds it: the attempts array only, no rows and no count yet. */
async function legacyGame(playerId: number, day: number, attempts: unknown[]) {
  await db
    .prepare("INSERT INTO daily_results (player_id, puzzle_id, daily_date, attempts, started_at, solved_at) VALUES (?, ?, ?, ?, 1, 2)")
    .bind(playerId, (await dailyItem(day)).id, dayDate(day), JSON.stringify(attempts))
    .run();
}

describe("Daily guesses (#183)", () => {
  it("saves each guess as its own row, with its text and the words it found, and the count on the game", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(400);
    const one = playGuess(item, FRESH_GAME, "qqq zzz").game;
    expect((await saveGuess(db, player, 400, item, null, one)).saved).toBe(true);
    const two = playGuess(item, one, item.text).game;
    expect((await saveGuess(db, player, 400, item, one, two)).saved).toBe(true);

    expect(await guessesOf(player.id, 400)).toEqual([
      { n: 1, guess: "qqq zzz", w: 0 },
      { n: 2, guess: item.text, w: two.locked.length },
    ]);
    expect(await countOf(player.id, 400)).toBe(2);
    expect(await readGame(db, player.id, 400, item)).toEqual(two);
  });

  it("adds no row for a stale guess (double tap, second device)", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(401);
    const one = playGuess(item, FRESH_GAME, "qqq").game;
    await saveGuess(db, player, 401, item, null, one);
    expect((await saveGuess(db, player, 401, item, null, playGuess(item, FRESH_GAME, "zzz").game)).saved).toBe(false);
    expect(await guessesOf(player.id, 401)).toEqual([{ n: 1, guess: "qqq", w: 0 }]);
    expect(await countOf(player.id, 401)).toBe(1);
  });

  it("refuses a guess without its game, and deletes the guesses with the game", async () => {
    const { player } = await makePlayer();
    const orphan = db.prepare("INSERT INTO daily_guesses (player_id, daily_date, guess_number, guess, words_found) VALUES (?, ?, 1, 'x', 0)").bind(player.id, dayDate(402));
    await expect(orphan.run()).rejects.toThrow();
    const item = await dailyItem(402);
    await saveGuess(db, player, 402, item, null, playGuess(item, FRESH_GAME, "qqq").game);
    await db.prepare("DELETE FROM players WHERE id = ?").bind(player.id).run();
    expect(await guessesOf(player.id, 402)).toEqual([]);
  });

  it("backfills every game from its attempts: typed guesses, compacted counts and blank entries", async () => {
    const { player } = await makePlayer();
    await legacyGame(player.id, 410, [{ guess: "the first", newlyLocked: 2 }, { guess: "the second", newlyLocked: 0 }]);
    await legacyGame(player.id, 411, [1, 0, 3]);
    await legacyGame(player.id, 412, [{ guess: "", newlyLocked: 0 }, { guess: "", newlyLocked: 0 }]);
    await legacyGame(player.id, 413, []);

    await db.prepare(backfill).run();

    expect(await guessesOf(player.id, 410)).toEqual([
      { n: 1, guess: "the first", w: 2 },
      { n: 2, guess: "the second", w: 0 },
    ]);
    expect(await guessesOf(player.id, 411)).toEqual([
      { n: 1, guess: null, w: 1 },
      { n: 2, guess: null, w: 0 },
      { n: 3, guess: null, w: 3 },
    ]);
    expect(await guessesOf(player.id, 412)).toEqual([
      { n: 1, guess: null, w: 0 },
      { n: 2, guess: null, w: 0 },
    ]);
    expect(await guessesOf(player.id, 413)).toEqual([]);
    expect([await countOf(player.id, 410), await countOf(player.id, 411), await countOf(player.id, 412), await countOf(player.id, 413)]).toEqual([2, 3, 2, 0]);
    // Run again (a retried deploy), it adds nothing.
    await db.prepare(backfill).run();
    expect(await guessesOf(player.id, 411)).toHaveLength(3);
  });
});

describe("Daily writes of the previous Worker during a deploy (attempts JSON)", () => {
  /** Its save of one more guess: the attempts array grows, guarded by its length. */
  async function legacyGuess(playerId: number, day: number, guess: string, newlyLocked: number) {
    const attempt = JSON.stringify({ guess, newlyLocked });
    await db
      .prepare("UPDATE daily_results SET attempts = json_insert(attempts, '$[#]', json(?)) WHERE player_id = ? AND daily_date = ? AND json_array_length(attempts) = ?")
      .bind(attempt, playerId, dayDate(day), (await attemptsOf(playerId, day)).length)
      .run();
  }

  it("land in daily_guesses and the count, and this release's guesses show in its attempts, whichever Worker takes each guess", async () => {
    const { player } = await makePlayer();
    const item = await dailyItem(420);
    await db.prepare("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at) VALUES (?, ?, '[]', 1)").bind(player.id, item.id).run();
    await legacyGuess(player.id, 420, "old worker", 0);
    const one = (await readGame(db, player.id, 420, item))!;
    expect(one.guesses).toBe(1);
    const two = playGuess(item, one, "new worker").game;
    expect((await saveGuess(db, player, 420, item, one, two)).saved).toBe(true);
    await legacyGuess(player.id, 420, "old again", 0);

    expect(await guessesOf(player.id, 420)).toEqual([
      { n: 1, guess: "old worker", w: 0 },
      { n: 2, guess: "new worker", w: 0 },
      { n: 3, guess: "old again", w: 0 },
    ]);
    expect(await countOf(player.id, 420)).toBe(3);
    expect(await attemptsOf(player.id, 420)).toEqual([
      { guess: "old worker", newlyLocked: 0 },
      { guess: "new worker", newlyLocked: 0 },
      { guess: "old again", newlyLocked: 0 },
    ]);
  });
});
