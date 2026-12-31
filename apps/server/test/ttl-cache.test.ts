import { afterEach, describe, expect, it, vi } from "vitest";
import { TtlCache } from "../src/platform/ttl-cache";

afterEach(() => vi.useRealTimers());

describe("TtlCache", () => {
  it("serves a value while it is fresh, then misses; a stale value stays readable as a fallback", () => {
    vi.useFakeTimers({ now: 0 });
    const cache = new TtlCache<string, number>({ ttlMs: 1000, maxEntries: 10 });
    cache.set("a", 1);
    vi.setSystemTime(999);
    expect(cache.get("a")).toBe(1);
    vi.setSystemTime(1000);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.getStale("a")).toBe(1);
  });

  it("keeps at most maxEntries, dropping the least recently used", () => {
    const cache = new TtlCache<string, number>({ ttlMs: 60_000, maxEntries: 2 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect([cache.get("a"), cache.get("b"), cache.get("c")]).toEqual([1, undefined, 3]);
  });

  it("keeps the values' total weight within its limit, dropping the least recently used, and never keeps one heavier than that", () => {
    const cache = new TtlCache<string, string>({ ttlMs: 60_000, maxEntries: 10, weight: { of: (value) => value.length, max: 5 } });
    cache.set("a", "aa");
    cache.set("b", "bb");
    cache.get("a");
    cache.set("c", "cc");
    expect([cache.get("a"), cache.get("b"), cache.get("c")]).toEqual(["aa", undefined, "cc"]);
    cache.set("a", "a");
    cache.set("d", "dd");
    expect([cache.get("a"), cache.get("c"), cache.get("d")]).toEqual(["a", "cc", "dd"]);
    cache.set("e", "eeeeee");
    expect(cache.has("e")).toBe(false);
    expect(cache.size).toBe(3);
  });

  it("loads a miss once for concurrent callers, stores it, and reloads on request", async () => {
    const cache = new TtlCache<string, number>({ ttlMs: 60_000, maxEntries: 2 });
    let loads = 0;
    const load = async () => ++loads;
    expect(await Promise.all([cache.getOrLoad("k", load), cache.getOrLoad("k", load)])).toEqual([1, 1]);
    expect(await cache.getOrLoad("k", load)).toBe(1);
    expect(await cache.getOrLoad("k", load, { reload: true })).toBe(2);
  });

  it("stores nothing when the load fails", async () => {
    const cache = new TtlCache<string, number>({ ttlMs: 60_000, maxEntries: 2 });
    await expect(cache.getOrLoad("k", async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(cache.has("k")).toBe(false);
  });

  it("deletes one key, the matching values, or everything", () => {
    const cache = new TtlCache<string, string>({ ttlMs: 60_000, maxEntries: 5 });
    cache.set("a", "x");
    cache.set("b", "x");
    cache.set("c", "y");
    cache.deleteWhere((v) => v === "x");
    expect(cache.size).toBe(1);
    cache.delete("c");
    expect(cache.size).toBe(0);
    cache.set("d", "z");
    cache.clear();
    expect(cache.get("d")).toBeUndefined();
  });
});
