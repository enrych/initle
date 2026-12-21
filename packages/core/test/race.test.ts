import { describe, expect, it } from "vitest";
import { CONFIG, RACE, racePool, stagePoints, raceItem, raceRanking } from "../src";
import { PUZZLES, packItems } from "./harness";

const pool = racePool(packItems(["idioms"]), false);

describe("raceItem", () => {
  it("gives both players the same order, however the packs were listed", () => {
    const other = racePool(packItems(["idioms", "movies"]), false);
    const same = racePool([...packItems(["movies"]), ...packItems(["idioms"])], false);
    for (let i = 0; i < 20; i++) expect(raceItem(same, 42, i)).toBe(raceItem(other, 42, i));
  });

  it("doesn't repeat a puzzle within one pass of the pool", () => {
    const ids = new Set(Array.from({ length: pool.length }, (_, i) => raceItem(pool, 7, i)));
    expect(ids.size).toBe(pool.length);
  });

  it("is endless: keeps going after the pool runs out", () => {
    const small = pool.slice(0, 3);
    const ids = Array.from({ length: 9 }, (_, i) => raceItem(small, 7, i));
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids.slice(3, 6)).size).toBe(3);
  });

  it("differs between seeds", () => {
    const a = Array.from({ length: 10 }, (_, i) => raceItem(pool, 1, i)).join();
    const b = Array.from({ length: 10 }, (_, i) => raceItem(pool, 2, i)).join();
    expect(a).not.toBe(b);
  });
});

describe("racePool", () => {
  it("is the puzzles' ids, sorted", () => {
    const ids = racePool([...packItems(["movies"]), ...packItems(["idioms"])], false);
    expect(ids).toEqual(packItems(["idioms", "movies"]).map((i) => i.id).sort());
  });
  it("family mode drops blocked items", () => {
    expect(racePool(PUZZLES, false)).toContain("movies-7");
    expect(racePool(PUZZLES, true)).not.toContain("movies-7");
    expect(racePool(PUZZLES, true).length).toBe(PUZZLES.length - 1);
  });
});

describe("stagePoints / RACE", () => {
  it("matches the stage points, 100 beyond the table", () => {
    CONFIG.STAGE_POINTS.forEach((p, s) => expect(stagePoints(s)).toBe(p));
    expect(stagePoints(99)).toBe(100);
  });
  it("offers 1, 2 and 3 minutes", () => {
    expect(RACE.DURATIONS).toEqual([60_000, 120_000, 180_000]);
    expect(RACE.DURATIONS).toContain(RACE.DEFAULT_MS);
  });
});

describe("raceRanking", () => {
  it("orders by solved then points; ties share a rank", () => {
    const r = raceRanking([
      { id: "a", solved: 3, points: 1200 },
      { id: "b", solved: 3, points: 1200 },
      { id: "c", solved: 4, points: 900 },
    ]);
    expect(r.map((x) => [x.id, x.rank])).toEqual([["c", 1], ["a", 2], ["b", 2]]);
  });
});
