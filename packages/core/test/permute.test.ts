import { describe, expect, it } from "vitest";
import { permute } from "../src";

describe("permute", () => {
  it("is a bijection of 0..n-1 for every size", () => {
    for (const n of [1, 2, 3, 4, 5, 7, 16, 17, 100, 257, 1000, 4097]) {
      const seen = new Set(Array.from({ length: n }, (_, i) => permute(i, n, 12345)));
      expect(seen.size, `n=${n}`).toBe(n);
      expect(Math.max(...seen)).toBe(n - 1);
    }
  });

  it("is deterministic per key, and different keys give different orders", () => {
    const order = (key: number) => Array.from({ length: 50 }, (_, i) => permute(i, 50, key));
    expect(order(7)).toEqual(order(7));
    expect(order(7)).not.toEqual(order(8));
    expect(order(7)).not.toEqual(Array.from({ length: 50 }, (_, i) => i));
  });

  it("spreads: the first position is roughly uniform over keys", () => {
    const n = 10;
    const hits = new Array<number>(n).fill(0);
    for (let key = 0; key < 5000; key++) hits[permute(0, n, key)]!++;
    for (const h of hits) expect(h).toBeGreaterThan(350); // 500 expected each
  });

  it("handles large packs", () => {
    const n = 500_000;
    const at = Array.from({ length: 1000 }, (_, i) => permute(i, n, 99));
    expect(new Set(at).size).toBe(1000);
    expect(at.every((x) => x >= 0 && x < n)).toBe(true);
  });

  it("refuses positions outside the domain", () => {
    expect(() => permute(5, 5, 1)).toThrow();
    expect(() => permute(0, 0, 1)).toThrow();
  });
});
