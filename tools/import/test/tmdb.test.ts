// The TMDB client: the token only in the Authorization header, answers cached for at most six months (the API terms'
// limit), and a 429 retried after its Retry-After.
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CACHE_MAX_AGE_MS, createTmdbClient, requestOf, tmdbToken } from "../src/tmdb";

const DAY_MS = 24 * 60 * 60 * 1000;
const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe("the TMDB client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends the token as a bearer header, never in the URL, and caches the answer", async () => {
    const fetch = vi.fn(async () => answer(200, { id: 11854 }));
    vi.stubGlobal("fetch", fetch);
    const cacheDir = mkdtempSync(join(tmpdir(), "initle-tmdb-"));
    const client = createTmdbClient({ token: "secret-token", cacheDir, now: () => Date.parse("2026-12-22T00:00:00Z") });
    expect(await client.get("/movie/11854", { language: "en-US" })).toEqual({ id: 11854 });
    expect(await client.get("/movie/11854", { language: "en-US" })).toEqual({ id: 11854 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.themoviedb.org/3/movie/11854?language=en-US");
    expect(url).not.toContain("secret-token");
    expect(init.headers).toMatchObject({ Authorization: "Bearer secret-token" });
    expect(readdirSync(cacheDir)).toHaveLength(1);
    expect(client.oldestAnswer()).toBe("2026-12-22T00:00:00.000Z");
  });

  it("fetches again an answer cached six months ago or more", async () => {
    const fetch = vi.fn(async () => answer(200, { n: fetch.mock.calls.length }));
    vi.stubGlobal("fetch", fetch);
    const cacheDir = mkdtempSync(join(tmpdir(), "initle-tmdb-"));
    let now = Date.parse("2026-01-01T00:00:00Z");
    const client = () => createTmdbClient({ token: "t", cacheDir, now: () => now });
    await client().get("/movie/1");
    now += CACHE_MAX_AGE_MS - DAY_MS;
    await client().get("/movie/1");
    expect(fetch).toHaveBeenCalledTimes(1);
    now += DAY_MS;
    await client().get("/movie/1");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(CACHE_MAX_AGE_MS).toBeLessThanOrEqual(183 * DAY_MS);
  });

  it("waits out a 429's Retry-After, then asks again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Pauses end at once; each one's length is recorded.
    const timeout = vi.spyOn(globalThis, "setTimeout").mockImplementation(((done: () => void) => {
      done();
      return 0;
    }) as unknown as typeof setTimeout);
    const fetch = vi.fn().mockResolvedValueOnce(answer(429, {}, { "retry-after": "7" })).mockResolvedValueOnce(answer(200, { ok: true }));
    vi.stubGlobal("fetch", fetch);
    const client = createTmdbClient({ token: "t", cacheDir: mkdtempSync(join(tmpdir(), "initle-tmdb-")) });
    expect(await client.get("/movie/2")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(timeout.mock.calls.map(([, ms]) => ms)).toContain(7_000);
  });

  it("stops at an answer that won't pass, saying which request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(401, {})));
    const client = createTmdbClient({ token: "t", cacheDir: mkdtempSync(join(tmpdir(), "initle-tmdb-")) });
    await expect(client.get("/movie/3")).rejects.toThrow("TMDB /movie/3 failed (401 ");
  });

  it("keys a request by its path and sorted parameters", () => {
    expect(requestOf("/discover/movie", { page: "2", include_adult: "false" })).toBe("/discover/movie?include_adult=false&page=2");
  });

  it("needs TMDB_TOKEN from the environment", () => {
    vi.stubEnv("TMDB_TOKEN", "");
    expect(() => tmdbToken()).toThrow("Set TMDB_TOKEN");
    vi.stubEnv("TMDB_TOKEN", "abc");
    expect(tmdbToken()).toBe("abc");
  });
});
