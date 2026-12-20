import { dayDate, dayNumber } from "@initle/core";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { type Content, LOW_UNUSED, dailyPuzzle, getContent, packSummaries, pickAhead, pickDaily, REPEAT_DAYS, testHooks } from "../src/content";
import { db } from "./helpers";

const run = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).run();
const version = async () => (await db.prepare("SELECT version FROM content_version").first<{ version: number }>())!.version;
const dailyOf = async (date: string) => (await db.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(date).all<{ id: string }>()).results.map((r) => r.id);
const today = dayDate(dayNumber(Date.now()));
/** An unused puzzle (no daily_date) the test can change freely. */
const unused = async (offset = 0) => (await db.prepare("SELECT id FROM puzzles WHERE daily_date IS NULL ORDER BY id LIMIT 1 OFFSET ?").bind(offset).first<{ id: string }>())!.id;

afterEach(() => {
  testHooks.forget();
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

  it("no REPLACE: it can't rewrite a Daily, take a Daily's date, or replace a pack", async () => {
    const todays = (await dailyOf(today))[0]!;
    const tomorrow = dayDate(dayNumber(Date.now()) + 1);
    const tomorrows = (await dailyOf(tomorrow))[0]!;
    const before = await version();
    await refused(`INSERT OR REPLACE INTO puzzles (id, pack_id, answer, hint) VALUES (?, ?, 'Rewritten answer here', 'A clue')`, todays, todays.split("-")[0]);
    await refused("INSERT OR REPLACE INTO puzzles (id, pack_id, answer, hint, daily_date) VALUES ('idioms-9003', 'idioms', 'Two words', 'A clue', ?)", tomorrow);
    await refused("REPLACE INTO packs (id, name, category, description, sort_order) VALUES ('idioms', 'Idioms', 'general', 'x', 1)");
    await refused("INSERT OR REPLACE INTO packs (id, name, category, description, sort_order) VALUES ('newpack', 'New', 'general', 'x', 1)");
    // UPDATE OR REPLACE onto a taken date would delete the other row too.
    await refused("UPDATE OR REPLACE puzzles SET daily_date = ? WHERE id = ?", tomorrow, await unused());
    expect(await dailyOf(today)).toEqual([todays]);
    expect(await dailyOf(tomorrow)).toEqual([tomorrows]);
    expect(await version()).toBe(before);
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

  it("every change bumps the content version", async () => {
    const before = await version();
    await run("UPDATE puzzles SET hint = hint || '.' WHERE id = ?", await unused());
    expect(await version()).toBe(before + 1);
  });
});

describe("content in memory", () => {
  it("loads packs in order with playable counts, and reloads when the version moves", async () => {
    const c = await getContent(db);
    expect(c.packs.map((p) => p.id)).toEqual(["idioms", "movies", "tv", "songs", "books", "bollywood", "quotes", "places", "hindisongs"]);
    expect(packSummaries(c)[1]).toEqual({ id: "movies", name: "Hollywood Movies", region: "hollywood", description: "Hollywood classics and hits", count: c.playable.get("movies")!.length });
    expect(await getContent(db)).toBe(c);
    const id = await unused(1);
    await run("UPDATE puzzles SET hint = 'Freshly edited clue' WHERE id = ?", id);
    expect(await getContent(db)).toBe(c); // within CHECK_MS: the copy in memory
    const fresh = await getContent(db, { fresh: true });
    expect(fresh).not.toBe(c);
    expect(fresh.byId.get(id)!.hint).toBe("Freshly edited clue");
  });

  it("a stale copy is checked in the background: the request gets the copy in memory at once", async () => {
    const c = await getContent(db);
    const id = await unused(3);
    await run("UPDATE puzzles SET hint = 'Edited in the console' WHERE id = ?", id);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
    const pending: Promise<unknown>[] = [];
    expect(await getContent(db, { waitUntil: (p) => pending.push(p) })).toBe(c);
    vi.useRealTimers();
    expect(pending.length).toBe(1);
    await Promise.all(pending);
    expect((await getContent(db)).byId.get(id)!.hint).toBe("Edited in the console");
  });

  it("a bad puzzle is logged and left out of play, but still found by id", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = await unused(2);
    const { answer } = (await db.prepare("SELECT answer FROM puzzles WHERE id = ?").bind(id).first<{ answer: string }>())!;
    // The hint gives the answer's longest word away.
    const word = answer.split(/\s+/).sort((a, b) => b.length - a.length)[0]!;
    await run("UPDATE puzzles SET hint = ? WHERE id = ?", `It's ${word}`, id);
    const c = await getContent(db, { fresh: true });
    const pack = id.slice(0, id.lastIndexOf("-"));
    expect(c.playable.get(pack)!.some((i) => i.id === id)).toBe(false);
    expect(c.byId.get(id)?.text).toBe(answer);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`Puzzle ${id} left out of play: hint gives away`));
  });

  it("a scheduled Daily is served even if it fails the checks", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await run("UPDATE puzzles SET hint = 'Kill a Mockingbird' WHERE daily_date = '2026-11-01'");
    const { item } = await dailyPuzzle(db, "2026-11-01");
    expect(item.text).toBe("To Kill a Mockingbird");
    expect((await getContent(db)).playable.get("books")!.some((i) => i.id === item.id)).toBe(false);
  });
});

describe("picking the Daily", () => {
  it("two pickers at once: one winner, both get its puzzle", async () => {
    const c = await getContent(db);
    const [a, b] = await Promise.all([pickDaily(db, "2099-03-01", c), pickDaily(db, "2099-03-01", await getContent(db, { fresh: true }))]);
    expect(a).toBe(b);
    expect(await dailyOf("2099-03-01")).toEqual([a]);
  });

  it("the job keeps today and the next 2 dates picked; a second run changes nothing", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await pickAhead(db);
    const dates = [0, 1, 2].map((d) => dayDate(dayNumber(Date.now()) + d));
    const picked = await Promise.all(dates.map(dailyOf));
    expect(picked.every((ids) => ids.length === 1)).toBe(true);
    // Today and tomorrow came from the seed (the compiled order).
    expect(picked[0]).toEqual(await dailyOf(today));
    await pickAhead(db);
    expect(await Promise.all(dates.map(dailyOf))).toEqual(picked);
  });

  it("requests only read; a date the job missed is picked on request, with an error logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await dailyPuzzle(db, "2099-04-01");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("The Daily of 2099-04-01 wasn't picked ahead"));
    expect(await dailyOf("2099-04-01")).toEqual([first.item.id]);
    error.mockClear();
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

  it("picks only unused playable puzzles, and warns when fewer than 60 are left", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = await getContent(db, { fresh: true });
    const few = [await unused(10), await unused(11)].map((id) => real.byId.get(id)!);
    const used = real.byId.get((await dailyOf("2026-11-01"))[0]!)!;
    const c: Content = { ...real, playable: new Map([["x", [used, ...few]]]), daily: new Map(real.daily) };
    const id = await pickDaily(db, "2099-05-01", c);
    expect(few.map((i) => i.id)).toContain(id);
    expect(warn).toHaveBeenCalledWith(`Only 2 unused puzzles left for the Daily: add more`);
    expect(LOW_UNUSED).toBe(60);
  });
});
