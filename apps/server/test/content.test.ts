import { dayDate, dayNumber, initials } from "@initle/core";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { randomPuzzles } from "../src/catalogue/draw";
import { fillInitials, numberAtBar } from "../src/catalogue/jobs";
import { CACHE_MS, getPacks, getPuzzle, packSummaries, PUZZLE_CACHE_SIZE } from "../src/catalogue/puzzles";
import { LOW_UNUSED, SQL } from "../src/catalogue/queries";
import { dailyPuzzle, drawUnused, pickAhead, pickDaily, REPEAT_DAYS } from "../src/daily/schedule";
import { SOLO_SQL, soloKey } from "../src/solo/progress";
import { soloNext } from "../src/solo/solo";
import { count, db, explain, forgetCaches, makePlayer } from "./helpers";

const run = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).run();
/** The server secret that keys Solo shuffles (PROGRESS_SECRET). */
const SECRET = "test-progress-secret";
const dailyOf = async (date: string) => (await db.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(date).all<{ id: string }>()).results.map((r) => r.id);
const today = dayDate(dayNumber(Date.now()));
/** An unused puzzle (no daily_date) the test can change freely. */
const unused = async (offset = 0) => (await db.prepare("SELECT id FROM puzzles WHERE daily_date IS NULL ORDER BY id LIMIT 1 OFFSET ?").bind(offset).first<{ id: string }>())!.id;

afterEach(() => {
  forgetCaches();
  vi.restoreAllMocks();
});

describe("puzzle guards (triggers and checks)", () => {
  const refused = (sql: string, ...binds: unknown[]) => expect(run(sql, ...binds)).rejects.toThrow();

  it("ids and packs are permanent", async () => {
    const id = await unused();
    await refused("UPDATE puzzles SET id = 'idioms-9999' WHERE id = ?", id);
    await refused("UPDATE puzzles SET pack_id = 'movies' WHERE id = ?", id);
    await refused("UPDATE packs SET id = 'sayings' WHERE id = 'idioms'");
  });

  it("a Daily keeps its date, answer and aliases, and can't be deleted; its hint and about stay editable", async () => {
    await refused("UPDATE puzzles SET answer = 'Something else entirely' WHERE daily_date = '2026-11-01'");
    await refused("UPDATE puzzles SET daily_date = NULL WHERE daily_date = '2026-11-01'");
    await refused("UPDATE puzzles SET daily_date = '2099-01-01' WHERE daily_date = '2026-11-01'");
    await refused("DELETE FROM puzzles WHERE daily_date = '2026-11-01'");
    // Found words are replayed from the guesses against the aliases (#94): a played Daily's can't change.
    await refused(`UPDATE puzzles SET aliases = '["Mockingbird"]' WHERE daily_date = '2026-11-01'`);
    await refused(`UPDATE puzzles SET aliases = '["Mockingbird"]' WHERE daily_date = date('now', '+1 day')`);
    await run(`UPDATE puzzles SET hint = 'A Harper Lee novel', about = 'Published 1960.' WHERE daily_date = '2026-11-01'`);
    expect(await dailyOf("2026-11-01")).toEqual(["books-1"]);
    // A later pick can still be edited.
    const later = await unused();
    await run("UPDATE puzzles SET daily_date = '2099-02-01' WHERE id = ?", later);
    await run(`UPDATE puzzles SET aliases = '["Another way"]' WHERE id = ?`, later);
  });

  it("about (#92): at most 200 characters, on insert and update", async () => {
    const id = await unused();
    await run("UPDATE puzzles SET about = ? WHERE id = ?", "x".repeat(200), id);
    await refused("UPDATE puzzles SET about = ? WHERE id = ?", "x".repeat(201), id);
    await refused("INSERT INTO puzzles (id, pack_id, answer, hint, about) VALUES ('idioms-9010', 'idioms', 'Two words', 'A clue', ?)", "x".repeat(201));
    await run("UPDATE puzzles SET about = NULL WHERE id = ?", id);
  });

  it("no REPLACE: it can't rewrite a Daily, take a Daily's date, or replace a pack", async () => {
    const todays = (await dailyOf(today))[0]!;
    const tomorrow = dayDate(dayNumber(Date.now()) + 1);
    const tomorrows = (await dailyOf(tomorrow))[0]!;
    await refused(`INSERT OR REPLACE INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, 'Rewritten answer here', 'A clue')`, todays, todays.split("-")[0]);
    await refused("INSERT OR REPLACE INTO puzzles (id, pack_id, answer, hint, daily_date) VALUES ('idioms-9003', 'idioms', 'Two words', 'A clue', ?)", tomorrow);
    await refused("REPLACE INTO packs (id, name, category, description, sort_order) VALUES ('idioms', 'Idioms', 'general', 'x', 1)");
    await refused("INSERT OR REPLACE INTO packs (id, name, category, description, sort_order) VALUES ('newpack', 'New', 'general', 'x', 1)");
    // UPDATE OR REPLACE onto a taken date would delete the other row too.
    await refused("UPDATE OR REPLACE puzzles SET daily_date = ? WHERE id = ?", tomorrow, await unused());
    expect(await dailyOf(today)).toEqual([todays]);
    expect(await dailyOf(tomorrow)).toEqual([tomorrows]);
  });

  it("today's and tomorrow's Dailies are frozen; later picks can be swapped in the console", async () => {
    const day = dayNumber(Date.now());
    const tomorrow = dayDate(day + 1);
    const later = dayDate(day + 2);
    await refused("UPDATE puzzles SET daily_date = NULL WHERE daily_date = ?", tomorrow);
    await refused("UPDATE puzzles SET answer = 'Something else entirely' WHERE daily_date = ?", tomorrow);
    await refused("DELETE FROM puzzles WHERE daily_date = ?", tomorrow);
    const [a, b] = [await unused(20), await unused(21)];
    await run("UPDATE puzzles SET daily_date = ? WHERE id = ?", later, a);
    await run("UPDATE puzzles SET answer = 'A swapped answer' WHERE id = ?", a);
    await run("UPDATE puzzles SET daily_date = NULL WHERE id = ?", a);
    await run("UPDATE puzzles SET daily_date = ? WHERE id = ?", later, b);
    expect(await dailyOf(later)).toEqual([b]);
    await run("DELETE FROM puzzles WHERE id = ?", b);
    expect(await dailyOf(later)).toEqual([]);
  });

  it("no backfill: a Daily can't be scheduled in the past", async () => {
    const id = await unused();
    await refused("UPDATE puzzles SET daily_date = '2026-11-02' WHERE id = ?", id);
    await refused("UPDATE puzzles SET daily_date = date('now', '-1 day') WHERE id = ?", id);
    await refused("INSERT INTO puzzles (id, pack_id, answer, hint, daily_date) VALUES ('idioms-9001', 'idioms', 'Two words', 'A clue', '2026-11-03')");
    // Two puzzles can't share a date.
    await refused("UPDATE puzzles SET daily_date = '2026-11-01' WHERE id = ?", id);
  });

  it("checks shape: 2+ words, a JSON list of aliases, '<pack>-<n>' ids, real dates", async () => {
    const insert = (id: string, answer: string, aliases = "[]", date: string | null = null) =>
      run("INSERT INTO puzzles (id, pack_id, answer, hint, aliases, daily_date) VALUES (?, 'idioms', ?, 'A clue', ?, ?)", id, answer, aliases, date);
    await expect(insert("idioms-9002", "Oneword")).rejects.toThrow();
    await expect(insert("idioms-9002", "Two words", "not json")).rejects.toThrow();
    await expect(insert("idioms-9002", "Two words", '{"a":1}')).rejects.toThrow();
    await expect(insert("movies-9002", "Two words")).rejects.toThrow();
    await expect(insert("idioms-09002", "Two words")).rejects.toThrow();
    await expect(insert("idioms-9002", "Two words", "[]", "2099-02-30")).rejects.toThrow();
    await insert("idioms-9002", "Two words");
    // Not a Daily: still free to change, or delete.
    await run("UPDATE puzzles SET answer = 'Three whole words' WHERE id = 'idioms-9002'");
    await run("DELETE FROM puzzles WHERE id = 'idioms-9002'");
  });

  it("numbers each pack's puzzles on insert (permanent, never given), and keeps the pack's count", async () => {
    const before = (await db.prepare("SELECT puzzle_count AS n, next_seq AS next FROM packs WHERE id = 'idioms'").first<{ n: number; next: number }>())!;
    expect(before.n).toBe(await count("puzzles", "pack_id = 'idioms'"));
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES ('idioms-9101', 'idioms', 'Brand new idiom', 'A clue')");
    const seq = async (id: string) => (await db.prepare("SELECT seq FROM puzzles WHERE id = ?").bind(id).first<{ seq: number }>())!.seq;
    expect(await seq("idioms-9101")).toBe(before.next);
    expect(await count("packs", "id = 'idioms' AND puzzle_count = ?", before.n + 1)).toBe(1);
    await refused("UPDATE puzzles SET seq = 1 WHERE id = 'idioms-9101'");
    await refused("INSERT INTO puzzles (id, pack_id, answer, hint, seq) VALUES ('idioms-9102', 'idioms', 'Another new one', 'A clue', 5000)");
    await run("DELETE FROM puzzles WHERE id = 'idioms-9101'");
    expect(await count("packs", "id = 'idioms' AND puzzle_count = ?", before.n)).toBe(1);
    // The highest one deleted: its number is never given again (a Solo cycle may already have passed it).
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES ('idioms-9103', 'idioms', 'Yet another idiom', 'A clue')");
    expect(await seq("idioms-9103")).toBe(before.next + 1);
    await run("DELETE FROM puzzles WHERE id = 'idioms-9103'");
    await refused("UPDATE packs SET next_seq = 1 WHERE id = 'idioms'");
    // Every puzzle has its number, unique in its pack.
    expect(await count("puzzles", "seq IS NULL")).toBe(0);
  });
});

const WORDS = ["Amber", "Brisk", "Cedar", "Dune", "Ember", "Fable", "Grove", "Harbor", "Ivory", "Juniper", "Kestrel", "Lantern", "Meadow", "Nectar", "Orchid", "Pebble"];
const addPuzzle = (pack: string, k: number) =>
  run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, ?, ?)", `${pack}-${k}`, pack, `${WORDS[k % 16]} ${WORDS[(k * 7 + 3) % 16]} ${k}`, `Clue number ${k}`);
let packs = 0;
/** A new pack of `size` puzzles ('<pack>-1' …), after the real ones in the picker. */
async function makePack(size: number): Promise<string> {
  const id = `tiny${"abcdefghijklmnopqrstuvwxyz"[packs++]}`;
  await run("INSERT INTO packs (id, name, category, description, sort_order) VALUES (?, ?, 'general', 'A test pack', ?)", id, `Pack ${id}`, 900 + packs);
  for (let k = 1; k <= size; k++) await addPuzzle(id, k);
  forgetCaches();
  return id;
}
const ids = (pack: string, ks: number[]) => ks.map((k) => `${pack}-${k}`);
/** Break a puzzle: its hint gives its first word away. */
const breakHint = (id: string) => run("UPDATE puzzles SET hint = 'It is ' || substr(answer, 1, instr(answer, ' ') - 1) WHERE id = ?", id);

describe("caches", () => {
  it("the packs list: in picker order with counts, read again after CACHE_MS", async () => {
    const list = await getPacks(db);
    expect(list.slice(0, 11).map((p) => p.id)).toEqual(["idioms", "movies", "tv", "songs", "books", "bollywood", "quotes", "places", "hindisongs", "worldmovies", "worldtv"]);
    expect(packSummaries(list)[1]).toEqual({ id: "movies", name: "Hollywood Movies", category: "hollywood", description: "Hollywood classics and hits", count: await count("puzzles", "pack_id = 'movies'") });
    await run("UPDATE packs SET name = 'Movies!' WHERE id = 'movies'");
    onTestFinished(() => run("UPDATE packs SET name = 'Hollywood Movies' WHERE id = 'movies'").then(() => {}));
    expect((await getPacks(db))[1]!.name).toBe("Hollywood Movies");
    vi.useFakeTimers({ now: Date.now() + CACHE_MS + 1, toFake: ["Date"] });
    expect((await getPacks(db))[1]!.name).toBe("Movies!");
    vi.useRealTimers();
  });

  it("the packs a picker offers: only those with playable titles", async () => {
    const empty = await makePack(0);
    const one = await makePack(1);
    const offered = packSummaries(await getPacks(db, { reload: true })).map((p) => p.id);
    expect(offered).toContain(one);
    expect(offered).toContain("movies");
    for (const id of [empty, "worldmovies", "worldtv"]) expect(offered).not.toContain(id);
  });

  it("a puzzle by id: read once, then cached for CACHE_MS", async () => {
    const id = await unused(1);
    const first = (await getPuzzle(db, id))!;
    await run("UPDATE puzzles SET hint = 'Freshly edited clue' WHERE id = ?", id);
    expect((await getPuzzle(db, id))!.hint).toBe(first.hint);
    vi.useFakeTimers({ now: Date.now() + CACHE_MS + 1, toFake: ["Date"] });
    expect((await getPuzzle(db, id))!.hint).toBe("Freshly edited clue");
    vi.useRealTimers();
    expect(await getPuzzle(db, "idioms-99999")).toBeNull();
    expect(PUZZLE_CACHE_SIZE).toBe(2000);
  });

  it("the Daily of a date: read by daily_date, cached; a hint edit shows after CACHE_MS", async () => {
    const { item } = await dailyPuzzle(db, "2026-11-01");
    expect(item.id).toBe("books-1");
    await run("UPDATE puzzles SET hint = 'A Harper Lee novel' WHERE id = 'books-1'");
    expect((await dailyPuzzle(db, "2026-11-01")).item.hint).toBe(item.hint);
    vi.useFakeTimers({ now: Date.now() + CACHE_MS + 1, toFake: ["Date"] });
    expect((await dailyPuzzle(db, "2026-11-01")).item.hint).toBe("A Harper Lee novel");
    vi.useRealTimers();
  });

  it("a scheduled Daily is served even if it fails the checks, with an error logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await run("UPDATE puzzles SET hint = 'Kill a Mockingbird' WHERE daily_date = '2026-11-01'");
    const { item } = await dailyPuzzle(db, "2026-11-01");
    expect(item.text).toBe("To Kill a Mockingbird");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("The Daily of 2026-11-01 (books-1) fails the checks, served anyway"));
  });
});

describe("Solo progress (per player and pack, on the server)", () => {
  /** Picks until the packs cycle (or `max` picks), returning the ids before that and the pick that cycled. */
  async function walk(who: Parameters<typeof soloNext>[1], packIds: string[], max = 50) {
    const seen: string[] = [];
    for (let k = 0; k < max; k++) {
      const pick = (await soloNext(db, who, packIds))!;
      if (pick.cycled) return { seen, next: pick };
      seen.push(pick.item.id);
    }
    return { seen, next: null };
  }

  it("walks a pack in a shuffled order without repeats, then starts a new cycle in a new order", async () => {
    const pack = await makePack(7);
    const { player } = await makePlayer();
    const who = { playerId: player.id, secret: SECRET };
    const remaining: number[] = [];
    const first: string[] = [];
    for (let k = 0; k < 7; k++) {
      const pick = (await soloNext(db, who, [pack]))!;
      expect(pick.cycled).toBe(false);
      first.push(pick.item.id);
      remaining.push(pick.remaining);
    }
    expect([...first].sort()).toEqual(ids(pack, [1, 2, 3, 4, 5, 6, 7]).sort());
    expect(first).not.toEqual(ids(pack, [1, 2, 3, 4, 5, 6, 7]));
    expect(remaining).toEqual([6, 5, 4, 3, 2, 1, 0]);
    const { seen, next } = await walk(who, [pack]);
    expect(seen).toEqual([]);
    const second = [next!.item.id, ...(await walk(who, [pack])).seen];
    expect([...second].sort()).toEqual([...first].sort());
    expect(second).not.toEqual(first);
    expect(await count("solo_progress", "player_id = ? AND pack_id = ? AND cycle = 2 AND position = 0", player.id, pack)).toBe(0);
    expect(await count("solo_progress", "player_id = ? AND pack_id = ? AND cycle = 2 AND position = 1", player.id, pack)).toBe(1);
  });

  it("the order is keyed by the server secret: another secret, another order", async () => {
    expect(await soloKey(SECRET, 1, "idioms", 0)).toBe(await soloKey(SECRET, 1, "idioms", 0));
    expect(await soloKey(SECRET, 1, "idioms", 0)).not.toBe(await soloKey("another-secret", 1, "idioms", 0));
    expect(await soloKey(SECRET, 1, "idioms", 0)).not.toBe(await soloKey(SECRET, 1, "idioms", 1));
  });

  it("the key is unchanged since #103 (players keep their order): a pinned vector", async () => {
    // Computed with the original inline HMAC import before #130 moved it to core crypto.ts.
    expect(await soloKey("test-secret", 42, "idioms", 3)).toBe(1019838858);
  });

  it("remaining counts the puzzles left, not the gaps", async () => {
    const pack = await makePack(6);
    await run("DELETE FROM puzzles WHERE id IN (?, ?)", `${pack}-2`, `${pack}-5`);
    forgetCaches();
    const who = { playerId: (await makePlayer()).player.id, secret: SECRET };
    const remaining: number[] = [];
    for (let k = 0; k < 4; k++) remaining.push((await soloNext(db, who, [pack]))!.remaining);
    expect(remaining).toEqual([3, 2, 1, 0]);
  });

  it("each player has their own order", async () => {
    const pack = await makePack(8);
    const a = (await walk({ playerId: (await makePlayer()).player.id, secret: SECRET }, [pack])).seen;
    const b = (await walk({ playerId: (await makePlayer()).player.id, secret: SECRET }, [pack])).seen;
    expect([...a].sort()).toEqual([...b].sort());
    expect(a).not.toEqual(b);
  });

  it("puzzles added mid-cycle join its end; deleted ones are skipped", async () => {
    const pack = await makePack(5);
    const who = { playerId: (await makePlayer()).player.id, secret: SECRET };
    const played: string[] = [];
    for (let k = 0; k < 2; k++) played.push((await soloNext(db, who, [pack]))!.item.id);
    const unplayed = ids(pack, [1, 2, 3, 4, 5]).filter((id) => !played.includes(id));
    await run("DELETE FROM puzzles WHERE id = ?", unplayed[0]!);
    await addPuzzle(pack, 6);
    await addPuzzle(pack, 7);
    forgetCaches(); // the packs list is cached for CACHE_MS: new puzzles join within that
    const { seen } = await walk(who, [pack]);
    expect([...seen].sort()).toEqual([...unplayed.slice(1), `${pack}-6`, `${pack}-7`].sort());
    expect(seen.slice(-2)).toEqual([`${pack}-6`, `${pack}-7`]);
  });

  it("several packs: no repeats until every one is played through", async () => {
    const [a, b] = [await makePack(3), await makePack(4)];
    const { seen, next } = await walk({ playerId: (await makePlayer()).player.id, secret: SECRET }, [a!, b!]);
    expect([...seen].sort()).toEqual([...ids(a!, [1, 2, 3]), ...ids(b!, [1, 2, 3, 4])].sort());
    expect(next!.cycled).toBe(true);
  });

  it("skips a puzzle that fails the checks, with an error logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const pack = await makePack(4);
    await breakHint(`${pack}-2`);
    const { seen } = await walk({ playerId: (await makePlayer()).player.id, secret: SECRET }, [pack]);
    expect([...seen].sort()).toEqual(ids(pack, [1, 3, 4]));
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`Puzzle ${pack}-2 skipped: hint gives away`));
  });

  it("finds the player by device token in the same trip; without a player, a random puzzle and nothing kept", async () => {
    const pack = await makePack(3);
    const { player, hash } = await makePlayer();
    expect((await soloNext(db, { tokenHash: hash, secret: SECRET }, [pack]))!.item.pack).toBe(pack);
    expect(await count("solo_progress", "player_id = ? AND position = 1", player.id)).toBe(1);
    const before = await count("solo_progress");
    expect((await soloNext(db, null, [pack]))!.item.pack).toBe(pack);
    expect((await soloNext(db, { tokenHash: "f".repeat(64), secret: SECRET }, [pack]))!.item.pack).toBe(pack);
    expect(await count("solo_progress")).toBe(before);
    expect(await soloNext(db, null, ["nosuchpack"])).toBeNull();
  });

  it("a player's progress goes with the player", async () => {
    const pack = await makePack(2);
    const { player } = await makePlayer();
    await soloNext(db, { playerId: player.id, secret: SECRET }, [pack]);
    expect(await count("solo_progress", "player_id = ?", player.id)).toBe(1);
    await run("DELETE FROM players WHERE id = ?", player.id);
    expect(await count("solo_progress", "player_id = ?", player.id)).toBe(0);
  });
});

describe("random draws for rooms", () => {
  it("draws n different puzzles of the chosen packs, leaving out exclusions", async () => {
    const skip = "idioms-1";
    const drawn = (await randomPuzzles(db, ["idioms", "movies"], 40, { exclude: new Set([skip]) }))!;
    expect(drawn.names).toEqual({ idioms: "Idioms & Sayings", movies: "Hollywood Movies" });
    expect(drawn.items.length).toBe(40);
    expect(new Set(drawn.items.map((i) => i.id)).size).toBe(40);
    expect(drawn.items.every((i) => (i.pack === "idioms" || i.pack === "movies") && i.id !== skip)).toBe(true);
  });

  it("a small pack gives what it has, minus puzzles that fail the checks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pack = await makePack(5);
    await breakHint(`${pack}-5`);
    const drawn = (await randomPuzzles(db, [pack], 40))!;
    expect(drawn.items.map((i) => i.id).sort()).toEqual(ids(pack, [1, 2, 3, 4]));
  });

  it("a family game's filter is applied in the draw, so it still gets n", async () => {
    const pack = await makePack(6);
    await run("UPDATE puzzles SET answer = 'What the fuck' WHERE id = ?", `${pack}-1`);
    const drawn = (await randomPuzzles(db, [pack], 5, { accept: (i) => !i.text.includes("fuck") }))!;
    expect(drawn.items.map((i) => i.id).sort()).toEqual(ids(pack, [2, 3, 4, 5, 6]));
  });

  it("an unknown pack: null", async () => {
    expect(await randomPuzzles(db, ["idioms", "nosuchpack"], 5)).toBeNull();
  });
});

describe("picking the Daily", () => {
  it("draws every unused puzzle about equally often, and never a used one", async () => {
    const pack = await makePack(10);
    const used = ids(pack, [1, 3, 5, 7, 9]);
    for (const [k, id] of used.entries()) await run("UPDATE puzzles SET daily_date = ? WHERE id = ?", `2150-01-0${k + 1}`, id);
    const packList = (await getPacks(db)).filter((p) => p.id === pack);
    const hits = new Map<string, number>();
    for (let k = 0; k < 1000; k++) {
      const id = (await drawUnused(db, packList))!.item.id;
      hits.set(id, (hits.get(id) ?? 0) + 1);
    }
    expect([...hits.keys()].sort()).toEqual(ids(pack, [10, 2, 4, 6, 8]));
    for (const n of hits.values()) expect(n).toBeGreaterThan(130); // 200 expected each
  });

  it("two pickers at once: one winner, both get its puzzle", async () => {
    const [a, b] = await Promise.all([pickDaily(db, "2099-03-01"), pickDaily(db, "2099-03-01")]);
    expect(a).toBe(b);
    expect(await dailyOf("2099-03-01")).toEqual([a]);
  });

  it("the job keeps yesterday (UTC-12 is still on it), today and the next 2 dates picked (UTC+14); a second run changes nothing", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await pickAhead(db);
    const dates = [-1, 0, 1, 2].map((d) => dayDate(dayNumber(Date.now()) + d));
    const picked = await Promise.all(dates.map(dailyOf));
    expect(picked.every((list) => list.length === 1)).toBe(true);
    // Today and tomorrow came from the seed (the compiled order).
    expect(picked[1]).toEqual(await dailyOf(today));
    await pickAhead(db);
    expect(await Promise.all(dates.map(dailyOf))).toEqual(picked);
  });

  it("requests only read; a date the job missed is picked on request, with an error logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await dailyPuzzle(db, "2099-04-01");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("The Daily of 2099-04-01 wasn't picked ahead"));
    expect(await dailyOf("2099-04-01")).toEqual([first.item.id]);
    error.mockClear();
    forgetCaches();
    expect((await dailyPuzzle(db, "2099-04-01")).item.id).toBe(first.item.id);
    expect(error).not.toHaveBeenCalled();
  });

  it("out of unused puzzles: the Daily repeats the one of a year before, with an error logged", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const date = dayDate(dayNumber(Date.UTC(2026, 10, 1)) + REPEAT_DAYS); // a year after day 1
    // Every puzzle scheduled years ahead: nothing unused to pick.
    await run("UPDATE puzzles SET daily_date = date('now', '+' || (rowid + 3000) || ' days') WHERE daily_date IS NULL");
    // Storage is shared by this file's tests: unschedule them again (far-off picks are editable).
    onTestFinished(() => run("UPDATE puzzles SET daily_date = NULL WHERE daily_date >= date('now', '+3000 days')").then(() => {}));
    const { item } = await dailyPuzzle(db, date);
    expect(item.id).toBe((await dailyOf("2026-11-01"))[0]);
    expect(await dailyOf(date)).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`No unused puzzle left for the Daily of ${date}`));
  });

  it("picks only unused puzzles that pass the checks, and the job warns when fewer than 60 are left", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const keep = [await unused(10), await unused(11), await unused(12)];
    await breakHint(keep[2]!);
    await run(`UPDATE puzzles SET daily_date = date('now', '+' || (rowid + 3000) || ' days') WHERE daily_date IS NULL AND id NOT IN (?, ?, ?)`, ...keep);
    onTestFinished(() => run("UPDATE puzzles SET daily_date = NULL WHERE daily_date >= date('now', '+3000 days')").then(() => {}));
    const picks = [await pickDaily(db, "2099-05-01"), await pickDaily(db, "2099-05-02")];
    expect([...picks].sort()).toEqual(keep.slice(0, 2).sort());
    expect(await pickDaily(db, "2099-05-03")).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`Puzzle ${keep[2]} skipped: hint gives away`));
    await pickAhead(db);
    expect(warn).toHaveBeenCalledWith("Only 1 unused puzzles left for the Daily: add more");
    expect(LOW_UNUSED).toBe(60);
  });
});

describe("queries", () => {
  it("every catalogue query seeks an index on puzzles (test/scale.test.ts checks them at 600k)", async () => {
    for (const [name, q] of Object.entries({ ...SQL, ...SOLO_SQL })) {
      const sql = typeof q === "function" ? q(3) : q;
      const plan = (await explain(sql)).join("; ");
      expect(plan, name).not.toMatch(/SCAN puzzles(?! USING (COVERING )?INDEX puzzles_unused)/);
    }
  });
});

describe("titles at scale: the popularity bar and initials (#144)", () => {
  const packRow = (id: string) => db.prepare("SELECT puzzle_count AS count, next_seq AS next FROM packs WHERE id = ?").bind(id).first();
  const seqOf = async (id: string) => (await db.prepare("SELECT seq FROM puzzles WHERE id = ?").bind(id).first<{ seq: number | null }>())!.seq;
  const initialsOf = async (id: string) => (await db.prepare("SELECT initials FROM puzzles WHERE id = ?").bind(id).first<{ initials: string }>())!.initials;
  const add = (pack: string, k: number, popularity: number) =>
    run("INSERT INTO puzzles (id, pack_id, answer, hint, popularity) VALUES (?, ?, ?, ?, ?)", `${pack}-${k}`, pack, `${WORDS[k % 16]} ${WORDS[(k * 7 + 3) % 16]} ${k}`, `Clue number ${k}`, popularity);

  it("the titles before it stay playable (a popularity no bar reaches); the packs an import fills have #104's bars", async () => {
    expect(await count("puzzles", "pack_id IN ('movies', 'books') AND popularity <> 1000000")).toBe(0);
    const bars = await db.prepare("SELECT id, min_popularity AS bar FROM packs WHERE id NOT LIKE 'tiny%' ORDER BY sort_order").all();
    expect(Object.fromEntries(bars.results.map((r) => [r.id, r.bar]))).toEqual({ idioms: 0, movies: 40, tv: 30, songs: 20, books: 30, bollywood: 10, quotes: 0, places: 0, hindisongs: 0, worldmovies: 25, worldtv: 12 });
    expect(await count("packs", "id NOT LIKE 'tiny%' AND puzzle_count <> (SELECT COUNT(*) FROM puzzles WHERE pack_id = packs.id)")).toBe(0);
  });

  it("an answer needs a letter or digit (else it has no initials), on insert and update", async () => {
    const id = await makePack(1);
    await expect(run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, '!! ??', 'A clue')", `${id}-2`, id)).rejects.toThrow(/no initials/);
    await expect(run("UPDATE puzzles SET answer = '— —' WHERE id = ?", `${id}-1`)).rejects.toThrow(/no initials/);
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, 'Rock & Roll', 'A clue')", `${id}-2`, id);
  });

  it("an older answer with no initials is logged and skipped, never holding the others up", async () => {
    const id = await makePack(0);
    await run("DROP TRIGGER puzzles_answer_has_initials_insert");
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, '!! ??', 'A clue')", `${id}-1`, id);
    await run("CREATE TRIGGER puzzles_answer_has_initials_insert BEFORE INSERT ON puzzles WHEN NEW.answer NOT GLOB '*[A-Za-z0-9&]*' BEGIN SELECT RAISE(ABORT, 'no initials'); END");
    onTestFinished(() => run("DELETE FROM puzzles WHERE id = ?", `${id}-1`).then(() => {}));
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, 'Two Words', 'A clue')", `${id}-2`, id);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fillInitials(db)).toBeGreaterThan(0);
    expect(await initialsOf(`${id}-2`)).toBe("T W");
    expect(error).toHaveBeenCalledWith(`Puzzle ${id}-1 has no initials: its answer has no letters or digits`);
  });

  it("a lowered bar's titles are numbered by the scheduled job, in random order, not by popularity", async () => {
    const id = await makePack(0);
    await run("UPDATE packs SET min_popularity = 1000 WHERE id = ?", id);
    for (let k = 1; k <= 40; k++) await add(id, k, k);
    expect(await packRow(id)).toEqual({ count: 0, next: 1 });
    await run("UPDATE packs SET min_popularity = 1 WHERE id = ?", id);
    expect(await packRow(id)).toEqual({ count: 0, next: 1 });
    expect(await numberAtBar(db)).toBe(40);
    expect(await packRow(id)).toEqual({ count: 40, next: 41 });
    const order = (await db.prepare("SELECT popularity FROM puzzles WHERE pack_id = ? ORDER BY seq").bind(id).all<{ popularity: number }>()).results.map((r) => r.popularity);
    expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, k) => k + 1));
    expect(order).not.toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toEqual([...order].sort((a, b) => b - a));
    expect(await numberAtBar(db)).toBe(0);
  });

  it("only titles at their pack's bar are numbered and counted; moving a popularity or the bar keeps both right", async () => {
    const id = await makePack(0);
    await run("UPDATE packs SET min_popularity = 50 WHERE id = ?", id);
    await add(id, 1, 80);
    await add(id, 2, 10);
    await add(id, 3, 50);
    expect([await seqOf(`${id}-1`), await seqOf(`${id}-2`), await seqOf(`${id}-3`)]).toEqual([1, null, 2]);
    expect(await packRow(id)).toEqual({ count: 2, next: 3 });
    // Reaches the bar: numbered next, counted.
    await run("UPDATE puzzles SET popularity = 60 WHERE id = ?", `${id}-2`);
    expect(await seqOf(`${id}-2`)).toBe(3);
    expect(await packRow(id)).toEqual({ count: 3, next: 4 });
    // Drops below it: keeps its number (a gap), uncounted; back at it: counted, same number.
    await run("UPDATE puzzles SET popularity = 5 WHERE id = ?", `${id}-1`);
    expect(await packRow(id)).toEqual({ count: 2, next: 4 });
    await run("UPDATE puzzles SET popularity = 55 WHERE id = ?", `${id}-1`);
    expect(await seqOf(`${id}-1`)).toBe(1);
    expect(await packRow(id)).toEqual({ count: 3, next: 4 });
    // The bar raised: counted again. Lowered: a title that never reached it is numbered.
    await add(id, 4, 20);
    await run("UPDATE packs SET min_popularity = 58 WHERE id = ?", id);
    expect(await packRow(id)).toEqual({ count: 1, next: 4 });
    await run("UPDATE packs SET min_popularity = 0 WHERE id = ?", id);
    expect(await packRow(id)).toEqual({ count: 3, next: 4 });
    await numberAtBar(db);
    expect(await seqOf(`${id}-4`)).toBe(4);
    expect(await packRow(id)).toEqual({ count: 4, next: 5 });
    // Deleted: a counted title is uncounted; one below the bar changes nothing.
    await run("UPDATE packs SET min_popularity = 50 WHERE id = ?", id);
    expect(await packRow(id)).toEqual({ count: 3, next: 5 });
    await run("DELETE FROM puzzles WHERE id = ?", `${id}-4`);
    expect(await packRow(id)).toEqual({ count: 3, next: 5 });
    await run("DELETE FROM puzzles WHERE id = ?", `${id}-3`);
    expect(await packRow(id)).toEqual({ count: 2, next: 5 });
  });

  it("Solo, rooms and the Daily draw only titles at the bar", async () => {
    const id = await makePack(6);
    await run("UPDATE puzzles SET popularity = 100 WHERE id IN (?, ?, ?)", ...ids(id, [1, 3, 5]));
    await run("UPDATE packs SET min_popularity = 100 WHERE id = ?", id);
    forgetCaches();
    const atBar = ids(id, [1, 3, 5]).sort();
    expect((await randomPuzzles(db, [id], 6))!.items.map((i) => i.id).sort()).toEqual(atBar);
    const player = (await makePlayer()).player;
    const solo = [];
    for (let k = 0; k < 3; k++) solo.push((await soloNext(db, { playerId: player.id, secret: SECRET }, [id]))!);
    expect(solo.map((s) => s.item.id).sort()).toEqual(atBar);
    expect(solo.map((s) => s.remaining)).toEqual([2, 1, 0]);
    const packList = (await getPacks(db)).filter((p) => p.id === id);
    expect(packList[0]!.count).toBe(3);
    for (let k = 0; k < 50; k++) expect(atBar).toContain((await drawUnused(db, packList))!.item.id);
  });

  it("initials are the board's (core initials()), filled by the scheduled job; an answer edit refills them", async () => {
    const id = await makePack(0);
    await run("INSERT INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, 'The Lord of the Rings: The Two Towers', 'A clue')", `${id}-1`, id);
    expect(await initialsOf(`${id}-1`)).toBe("");
    expect(await fillInitials(db)).toBeGreaterThan(0);
    expect(await initialsOf(`${id}-1`)).toBe("T L O T R : T T T");
    expect(await count("puzzles", "initials = ''")).toBe(0);
    expect(await fillInitials(db)).toBe(0);
    // An answer edit leaves them to refill; '&', numbers and punctuation as on the board.
    await run("UPDATE puzzles SET answer = 'Ocean''s 11 & Friends!' WHERE id = ?", `${id}-1`);
    expect(await initialsOf(`${id}-1`)).toBe("");
    await fillInitials(db);
    expect(await initialsOf(`${id}-1`)).toBe(initials("Ocean's 11 & Friends!"));
    expect(await initialsOf(`${id}-1`)).toBe("O 11 & F");
    // Written with the answer (as the import does): kept.
    await run("UPDATE puzzles SET answer = 'Brand New Day', initials = 'B N D' WHERE id = ?", `${id}-1`);
    expect(await initialsOf(`${id}-1`)).toBe("B N D");
  });
});
