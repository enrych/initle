import { describe, expect, it } from "vitest";
import { CONFIG, RACE, containsBlocked, racePoints, racePool, raceItem, raceRanking, type Item } from "../src";

const pool = racePool(["idioms"], false);

describe("raceItem", () => {
  it("gives both players the same order, however the packs were listed", () => {
    const other = racePool(["idioms", "movies"], false);
    const same = racePool(["movies", "idioms"], false);
    for (let i = 0; i < 20; i++) expect(raceItem(same, 42, i).id).toBe(raceItem(other, 42, i).id);
  });

  it("doesn't repeat a puzzle within one pass of the pool", () => {
    const ids = new Set(Array.from({ length: pool.length }, (_, i) => raceItem(pool, 7, i).id));
    expect(ids.size).toBe(pool.length);
  });

  it("is endless: keeps going after the pool runs out", () => {
    const small: Item[] = pool.slice(0, 3);
    const ids = Array.from({ length: 9 }, (_, i) => raceItem(small, 7, i).id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids.slice(3, 6)).size).toBe(3);
  });

  it("differs between seeds", () => {
    const a = Array.from({ length: 10 }, (_, i) => raceItem(pool, 1, i).id).join();
    const b = Array.from({ length: 10 }, (_, i) => raceItem(pool, 2, i).id).join();
    expect(a).not.toBe(b);
  });
});

describe("racePool", () => {
  it("is memoised per packs and family", () => {
    expect(racePool(["idioms"], false)).toBe(racePool(["idioms"], false));
    expect(racePool(["idioms"], true)).not.toBe(racePool(["idioms"], false));
  });
  it("is sorted by id", () => {
    const ids = racePool(["movies", "idioms"], false).map((i) => i.id);
    expect(ids).toEqual([...ids].sort());
  });
  it("family mode drops blocked items", () => {
    const all = ["idioms", "movies", "tv", "songs", "books", "bollywood", "quotes", "places", "hindisongs"];
    for (const i of racePool(all, true)) expect(containsBlocked(i.text)).toBe(false);
  });
});

describe("racePoints / RACE", () => {
  it("matches the stage points, 100 beyond the table", () => {
    CONFIG.STAGE_POINTS.forEach((p, s) => expect(racePoints(s)).toBe(p));
    expect(racePoints(99)).toBe(100);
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
