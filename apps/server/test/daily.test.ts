import { describe, expect, it } from "vitest";
import { type DailyGame, readGame, saveGuess } from "../src/daily";
import { db, makePlayer } from "./helpers";

const win = (guesses = 1): DailyGame => ({ guesses, locked: [0], attempts: [{ guess: "x", newlyLocked: 1 }], done: true, solved: true });
const loss: DailyGame = { guesses: 5, locked: [], attempts: [], done: true, solved: false };
const streakOf = async (id: string) => db.prepare("SELECT cur_streak c, best_streak b, last_solved_day d FROM players WHERE id = ?").bind(id).first<{ c: number; b: number; d: number }>();

describe("Daily streaks (saveGuess)", () => {
  it("starts at 1, grows on consecutive days, restarts after a gap but keeps the best", async () => {
    const { player } = await makePlayer();
    await saveGuess(db, player, 10, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: 10 });
    await saveGuess(db, player, 11, null, win());
    await saveGuess(db, player, 12, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 3, b: 3, d: 12 });
    await saveGuess(db, player, 15, null, win());
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 3, d: 15 });
  });

  it("resets the streak on a failed Daily", async () => {
    const { player } = await makePlayer();
    await saveGuess(db, player, 10, null, win());
    await saveGuess(db, player, 11, null, loss);
    expect(await streakOf(player.id)).toMatchObject({ c: 0, b: 1 });
  });

  it("counts a finish once, even if the same finish is sent twice", async () => {
    const { player } = await makePlayer();
    expect(await saveGuess(db, player, 10, null, win())).toBe(true);
    expect(await saveGuess(db, player, 10, null, win())).toBe(false);
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: 10 });
  });

  it("does not let a finished game be overwritten or an old day rewind the streak", async () => {
    const { player } = await makePlayer();
    await saveGuess(db, player, 10, null, win());
    await saveGuess(db, player, 9, null, win()); // an older day finished late
    expect(await streakOf(player.id)).toEqual({ c: 1, b: 1, d: 10 });
    expect(await saveGuess(db, player, 10, win(), { ...loss, guesses: 2 })).toBe(false);
    expect((await readGame(db, player.id, 10))?.solved).toBe(true);
  });
});

describe("Daily game state", () => {
  it("saves progress and refuses a stale write (double tap, second device)", async () => {
    const { player } = await makePlayer();
    expect(await readGame(db, player.id, 20)).toBeNull();
    const one: DailyGame = { guesses: 1, locked: [2], attempts: [{ guess: "a", newlyLocked: 1 }], done: false, solved: false };
    expect(await saveGuess(db, player, 20, null, one)).toBe(true);
    expect(await readGame(db, player.id, 20)).toMatchObject({ guesses: 1, locked: [2], done: false, legacy: false });
    // Another request still thinks the game is at 0 guesses: it loses.
    expect(await saveGuess(db, player, 20, null, { ...one, locked: [3] })).toBe(false);
    expect((await readGame(db, player.id, 20))?.locked).toEqual([2]);
    expect(await saveGuess(db, player, 20, one, { ...one, guesses: 2 })).toBe(true);
  });
});
