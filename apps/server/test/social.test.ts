import { UUID_V7_RE, dayDate } from "@initle/core";
import { describe, expect, it } from "vitest";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { addFriend, removeFriend } from "../src/players/friends";
import { liveStreak, type Player } from "../src/players/player";
import { findPlayer } from "../src/players/player-repo";
import { saveProfile, TOO_MANY } from "../src/players/players";
import { count, dailyItem, db, makePlayer, newToken, putResult, setStreak } from "./helpers";

/** Noon UTC of day `day`: players without a time zone are on that day. */
const noon = (day: number) => Date.parse(`${dayDate(day)}T12:00:00Z`);
const boardOf = async (day: number, today: number, me: Player | null) => (await dailyItem(day), globalBoard(db, day, me, noon(today)));

describe("liveStreak", () => {
  it("survives until the day after the last day played ends", () => {
    expect(liveStreak({ cur_streak: 4, last_played_date: dayDate(10) }, 10)).toBe(4); // played today
    expect(liveStreak({ cur_streak: 4, last_played_date: dayDate(10) }, 11)).toBe(4); // played yesterday: still alive
    expect(liveStreak({ cur_streak: 4, last_played_date: dayDate(10) }, 12)).toBe(0); // missed a day
  });
});

describe("players", () => {
  it("creates a player with a friend code and a private UUIDv7 account id", async () => {
    const { player } = await makePlayer("Ann");
    expect(player.friend_code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(player.id).toBeTypeOf("number");
    expect(player.account_id).toMatch(UUID_V7_RE);
    expect(player.cur_streak).toBe(0);
  });

  it("finds the player by token, and updates (not duplicates) on a second upsert", async () => {
    const { player, token } = await makePlayer("Ann");
    expect((await findPlayer(db, token))?.id).toBe(player.id);
    const res = await saveProfile(db, token, { name: "Annie", avatar: "cat", hidden: true }, async () => true);
    expect(res).toMatchObject({ id: player.id, account_id: player.account_id, name: "Annie", avatar: "cat", show_on_leaderboard: 0 });
    expect((await findPlayer(db, token))?.name).toBe("Annie");
    expect(await count("devices", "player_id = ?", player.id)).toBe(1);
  });

  it("refuses new players over the limit, but still lets existing ones update", async () => {
    const t = newToken();
    await expect(saveProfile(db, t, { name: "Bob", avatar: "fox" }, async () => false)).rejects.toMatchObject({ status: 429, message: TOO_MANY, code: "TOO_MANY_PLAYERS" });
    expect(await findPlayer(db, t)).toBeNull();
    const { token } = await makePlayer("Cy");
    expect(await saveProfile(db, token, { name: "Cyrus", avatar: "fox" }, async () => false)).toMatchObject({ name: "Cyrus" });
  });

  it("rejects a bad name without creating anything", async () => {
    const t = newToken();
    await expect(saveProfile(db, t, { name: "   ", avatar: "fox" }, async () => true)).rejects.toMatchObject({ status: 400 });
    expect(await findPlayer(db, t)).toBeNull();
  });
});

describe("friends", () => {
  it("adds in both directions, idempotently, and removes both", async () => {
    const a = (await makePlayer("A")).player;
    const b = (await makePlayer("B")).player;
    expect(await addFriend(db, a, b.friend_code)).toMatchObject({ ok: true, friend: { id: b.friend_code, name: "B" } });
    await addFriend(db, a, b.friend_code);
    expect(await count("friends", "player_id IN (?, ?)", a.id, b.id)).toBe(2);
    await removeFriend(db, b, a.friend_code);
    expect(await count("friends", "player_id IN (?, ?)", a.id, b.id)).toBe(0);
  });

  it("rejects your own code and unknown codes", async () => {
    const a = (await makePlayer("A")).player;
    await expect(addFriend(db, a, a.friend_code)).rejects.toMatchObject({ status: 400 });
    await expect(addFriend(db, a, "ZZZZZZ")).rejects.toMatchObject({ status: 400, message: "No player with that code." });
  });
});

describe("friendsBoard", () => {
  it("lists me and my friends only, with today's result and live streaks", async () => {
    const me = (await makePlayer("Me")).player;
    const pal = (await makePlayer("Pal")).player;
    const stranger = (await makePlayer("Stranger")).player;
    await addFriend(db, me, pal.friend_code);
    await setStreak(pal.id, 3, 5, 99); // solved yesterday (today = 100): alive
    await setStreak(me.id, 2, 2, 90); // lapsed
    await putResult(pal.id, 100, { guesses: 2, solved: true, ms: 7000 });
    await putResult(stranger.id, 100, { guesses: 1, solved: true });

    const friends = await friendsBoard(db, me, (await dailyItem(100), dayDate(100)), noon(100));
    expect(friends.map((r) => r.id).sort()).toEqual([me.friend_code, pal.friend_code].sort());
    const mine = friends.find((r) => r.me)!;
    const theirs = friends.find((r) => r.id === pal.friend_code)!;
    expect(mine).toMatchObject({ id: me.friend_code, streak: 0, best: 2, today: null });
    expect(theirs).toMatchObject({ me: false, streak: 3, best: 5, today: { guesses: 2, solved: true, done: true, ms: 7000 } });
  });
});

describe("globalBoard", () => {
  const DAY = 500; // each test below uses its own day (DAY, +1, +2, +3) and its own streak window, so none sees another's rows

  it("ranks solved first, then fewest guesses, then fastest; leaves out hidden and unfinished", async () => {
    const slowTwo = (await makePlayer("slowTwo")).player;
    const fastTwo = (await makePlayer("fastTwo")).player;
    const one = (await makePlayer("one")).player;
    const failed = (await makePlayer("failed")).player;
    const hidden = (await makePlayer("hidden", { hidden: true })).player;
    const playing = (await makePlayer("playing")).player;
    await putResult(failed.id, DAY, { guesses: 1, solved: false, ms: 1 }); // fewer guesses but not solved: last
    await putResult(slowTwo.id, DAY, { guesses: 2, solved: true, ms: 9000 });
    await putResult(fastTwo.id, DAY, { guesses: 2, solved: true, ms: 3000 });
    await putResult(one.id, DAY, { guesses: 1, solved: true, ms: 20000 });
    await putResult(hidden.id, DAY, { guesses: 1, solved: true, ms: 1 });
    await putResult(playing.id, DAY, { guesses: 1, solved: true, done: false, ms: 1 });

    const board = await boardOf(DAY, DAY, null);
    expect(board.top.map((r) => r.name)).toEqual(["one", "fastTwo", "slowTwo", "failed"]);
    expect(board.top.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(board.total).toBe(4);
    expect(board.me).toBeNull();
  });

  it("gives me my rank (hidden players don't push me down) and marks my row", async () => {
    const day = DAY + 1;
    const a = (await makePlayer("a")).player;
    const me = (await makePlayer("me")).player;
    const hidden = (await makePlayer("h", { hidden: true })).player;
    await putResult(a.id, day, { guesses: 1, solved: true, ms: 1000 });
    await putResult(hidden.id, day, { guesses: 1, solved: true, ms: 1 });
    await putResult(me.id, day, { guesses: 3, solved: true, ms: 1000 });

    const board = await boardOf(day, day, me);
    expect(board.me).toMatchObject({ rank: 2, today: { guesses: 3, solved: true, done: true } });
    expect(board.top.find((r) => r.me)?.rank).toBe(2);
  });

  it("gives no rank to someone who hasn't finished", async () => {
    const day = DAY + 2;
    const me = (await makePlayer("me")).player;
    await putResult(me.id, day, { guesses: 1, solved: false, done: false });
    expect((await boardOf(day, day, me)).me).toBeNull();
  });

  it("lists live streaks longest first, ties by most recent solve, without hidden or lapsed", async () => {
    const today = 700;
    const long = (await makePlayer("long")).player;
    const tieOld = (await makePlayer("tieOld")).player;
    const tieNew = (await makePlayer("tieNew")).player;
    const lapsed = (await makePlayer("lapsed")).player;
    const hid = (await makePlayer("hid", { hidden: true })).player;
    await setStreak(long.id, 9, 9, today);
    await setStreak(tieOld.id, 4, 4, today - 1);
    await setStreak(tieNew.id, 4, 6, today);
    await setStreak(lapsed.id, 20, 20, today - 2);
    await setStreak(hid.id, 30, 30, today);

    const names = (await boardOf(DAY + 3, today, null)).streaks.map((r) => r.name);
    expect(names).toEqual(["long", "tieNew", "tieOld"]);
  });

  it("keeps the boards 30 s for every viewer (#93), but my rank is always fresh", async () => {
    const day = DAY + 4;
    const a = (await makePlayer("a")).player;
    const me = (await makePlayer("me")).player;
    await putResult(a.id, day, { guesses: 2, solved: true });
    expect((await boardOf(day, day, null)).top.map((r) => r.name)).toEqual(["a"]);
    await putResult(me.id, day, { guesses: 1, solved: true });
    const cached = await boardOf(day, day, me);
    expect(cached.top.map((r) => r.name)).toEqual(["a"]);
    expect(cached.total).toBe(1);
    expect(cached.me).toMatchObject({ rank: 1, today: { guesses: 1, solved: true } });
    // A finish or a hide in this isolate drops its copy (saveGuess, saveProfile).
    forgetBoards();
    const fresh = await boardOf(day, day, me);
    expect(fresh.top.map((r) => [r.name, r.me])).toEqual([["me", true], ["a", false]]);
  });

  it("drops this isolate's boards when a player hides", async () => {
    const day = DAY + 5;
    const { player: shy, token } = await makePlayer("shy");
    await putResult(shy.id, day, { guesses: 1, solved: true });
    expect((await boardOf(day, day, null)).top.map((r) => r.name)).toEqual(["shy"]);
    await saveProfile(db, token, { name: "shy", avatar: "fox", hidden: true }, async () => false);
    expect((await boardOf(day, day, null)).top).toEqual([]);
  });
});
