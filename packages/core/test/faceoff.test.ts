import { describe, expect, it } from "vitest";
import { FACEOFF, PACKS, faceoffItem, faceoffWinner, type Item } from "../src";

const pool = PACKS.idioms!.items;

describe("faceoffItem", () => {
  it("gives both players the same order, whatever order the pool comes in", () => {
    const reversed = [...pool].reverse();
    for (let i = 0; i < 20; i++) expect(faceoffItem(reversed, 42, i).id).toBe(faceoffItem(pool, 42, i).id);
  });

  it("doesn't repeat a puzzle within one pass of the pool", () => {
    const ids = new Set(Array.from({ length: pool.length }, (_, i) => faceoffItem(pool, 7, i).id));
    expect(ids.size).toBe(pool.length);
  });

  it("is endless: keeps going after the pool runs out", () => {
    const small: Item[] = pool.slice(0, 3);
    const ids = Array.from({ length: 9 }, (_, i) => faceoffItem(small, 7, i).id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids.slice(3, 6)).size).toBe(3);
  });

  it("differs between seeds", () => {
    const a = Array.from({ length: 10 }, (_, i) => faceoffItem(pool, 1, i).id).join();
    const b = Array.from({ length: 10 }, (_, i) => faceoffItem(pool, 2, i).id).join();
    expect(a).not.toBe(b);
  });
});

describe("faceoffWinner", () => {
  it("most solved wins", () => {
    expect(faceoffWinner({ solved: 5, points: 100 }, { solved: 4, points: 2000 })).toBe("a");
    expect(faceoffWinner({ solved: 1, points: 500 }, { solved: 2, points: 100 })).toBe("b");
  });
  it("ties go to points, then a draw", () => {
    expect(faceoffWinner({ solved: 3, points: 900 }, { solved: 3, points: 1200 })).toBe("b");
    expect(faceoffWinner({ solved: 3, points: 900 }, { solved: 3, points: 900 })).toBe("draw");
  });
});

describe("FACEOFF", () => {
  it("offers 1, 2 and 3 minutes", () => {
    expect(FACEOFF.DURATIONS).toEqual([60_000, 120_000, 180_000]);
    expect(FACEOFF.DURATIONS).toContain(FACEOFF.DEFAULT_DURATION);
  });
});
