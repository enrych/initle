import { UUID_V7_RE, dayDate } from "@initle/core";
import { describe, expect, it } from "vitest";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { addFriend, removeFriend } from "../src/players/friends";
import { liveStreak } from "../src/players/player";
import { findPlayerByAccountId } from "../src/players/player-repo";
import { saveProfile, TOO_MANY } from "../src/players/players";
import { count, db, makePlayer, newToken, setStreak } from "./helpers";

/** Noon UTC of day `day`: players without a time zone are on that day. */
const noon = (day: number) => Date.parse(`${dayDate(day)}T12:00:00Z`);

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

  it("finds the player by account id, and updates (not duplicates) on a second save", async () => {
    const { player } = await makePlayer("Ann");
    expect((await findPlayerByAccountId(db, player.account_id))?.id).toBe(player.id);
    const before = await count("players");
    const res = await saveProfile(db, player, { name: "Annie", avatar: "cat", hidden: true }, async () => true);
    expect(res).toMatchObject({ id: player.id, account_id: player.account_id, name: "Annie", emoji: "cat", show_on_leaderboard: 0 });
    expect((await findPlayerByAccountId(db, player.account_id))?.name).toBe("Annie");
    expect(await count("players")).toBe(before);
  });

  it("refuses new players over the limit, but still lets existing ones update", async () => {
    const before = await count("players");
    await expect(saveProfile(db, null, { name: "Bob", avatar: "fox" }, async () => false)).rejects.toMatchObject({ status: 429, message: TOO_MANY, code: "TOO_MANY_PLAYERS" });
    expect(await count("players")).toBe(before);
    const { player } = await makePlayer("Cy");
    expect(await saveProfile(db, player, { name: "Cyrus", avatar: "fox" }, async () => false)).toMatchObject({ name: "Cyrus" });
  });

  it("rejects a bad name without creating anything", async () => {
    const before = await count("players");
    await expect(saveProfile(db, null, { name: "   ", avatar: "fox" }, async () => true)).rejects.toMatchObject({ status: 400 });
    expect(await count("players")).toBe(before);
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
  it("lists me and my friends only, with their live streaks", async () => {
    const me = (await makePlayer("Me")).player;
    const pal = (await makePlayer("Pal")).player;
    await makePlayer("Stranger");
    await addFriend(db, me, pal.friend_code);
    await setStreak(pal.id, 3, 5, 99); // played yesterday (today = 100): alive
    await setStreak(me.id, 2, 2, 90); // lapsed

    const friends = await friendsBoard(db, me, 100, noon(100));
    expect(friends.map((r) => r.id).sort()).toEqual([me.friend_code, pal.friend_code].sort());
    expect(friends.find((r) => r.me)).toMatchObject({ id: me.friend_code, streak: 0, best: 2 });
    expect(friends.find((r) => r.id === pal.friend_code)).toMatchObject({ me: false, streak: 3, best: 5 });
  });
});

describe("globalBoard", () => {
  it("lists live streaks longest first, ties by the latest day played, without hidden or lapsed, and marks my row", async () => {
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

    forgetBoards();
    const board = await globalBoard(db, tieNew, today, noon(today));
    expect(board.streaks.map((r) => [r.rank, r.name, r.streak, r.best, r.me])).toEqual([
      [1, "long", 9, 9, false],
      [2, "tieNew", 4, 6, true],
      [3, "tieOld", 4, 4, false],
    ]);
  });

  it("keeps the board 10 s for every viewer (#93), and drops this isolate's copy when a player hides", async () => {
    const today = 900;
    const { player: shy } = await makePlayer("shy");
    await setStreak(shy.id, 5, 5, today);
    forgetBoards();
    expect((await globalBoard(db, null, today, noon(today))).streaks.map((r) => r.name)).toEqual(["shy"]);
    const late = (await makePlayer("late")).player;
    await setStreak(late.id, 8, 8, today);
    expect((await globalBoard(db, null, today, noon(today))).streaks.map((r) => r.name)).toEqual(["shy"]);
    await saveProfile(db, shy, { name: "shy", avatar: "fox", hidden: true }, async () => false);
    expect((await globalBoard(db, null, today, noon(today))).streaks.map((r) => r.name)).toEqual(["late"]);
  });
});
