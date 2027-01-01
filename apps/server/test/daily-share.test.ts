// A shared Daily result (#349): the friend link naming the Daily previews as an image of the player's result (a "?"
// tile per initial, the count and the streak; never the initials, which who sees it may not have played, nor a name), drawn once and then served from the cache.
import { type DailyToday, dateDay, dayDate, dailyResultImagePath, sharedDailyResultPath } from "@initle/core";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSharedResult } from "../src/daily/daily";
import { buildResultImageSvg } from "../src/daily/result-image-svg";
import worker from "../src/index";
import { addEntity, addStreak, countingDb, makePlayer, setDaily } from "./helpers";

const ORIGIN = "https://initle.test";
const shareEnv = { ...env, PROGRESS_SECRET: "test-share-secret" } as Env;
const NAMES = ["Bongo Bingo", "Bramble Burrow", "Bright Bay"];
const GAME_SECONDS = 90;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
/** The app's page as the assets serve it: index.html's preview tags. */
const APP_PAGE = `<html><head><meta property="og:title" content="Initle" /><meta property="og:image" content="${ORIGIN}/og.png" /><meta property="og:url" content="${ORIGIN}/" /><meta name="twitter:image" content="${ORIGIN}/og.png" /></head><body></body></html>`;

let lastDay = dateDay("2027-05-01");
let requests = 0;

type Init = { method?: string; headers?: Record<string, string>; body?: string };

/** A request from its own IP, so no test spends another's rate limit. */
async function request(path: string, { method = "GET", headers = {}, body }: Init = {}, callEnv: Env = shareEnv) {
  const ip = `10.77.${++requests >> 8}.${requests & 255}`;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`${ORIGIN}${path}`, { method, body, headers: { ...headers, "cf-connecting-ip": ip } }), callEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** A player whose game of a new BB Daily found `found` of NAMES, after a streak of `streakBefore` days: not yet over. */
async function playDaily(found: readonly string[], streakBefore = 0) {
  const day = ++lastDay;
  await setDaily(dayDate(day), "BB");
  vi.setSystemTime(Date.parse(`${dayDate(day)}T10:00:00Z`));
  const { player, token } = await makePlayer("Sharer");
  if (streakBefore > 0) await addStreak(player.id, day - 1, streakBefore);
  const headers = { "content-type": "application/json", "x-initle-token": token };
  const started = (await (await request("/api/daily/games", { method: "POST", headers })).json()) as DailyToday;
  expect(started.status).toBe("playing");
  for (const text of found) await request("/api/daily/entries", { method: "POST", headers, body: JSON.stringify({ day, text }) });
  return { day, player };
}

const endGame = () => vi.setSystemTime(Date.now() + (GAME_SECONDS + 1) * 1000);

beforeAll(async () => {
  for (const [rank, label] of NAMES.entries()) await addEntity(label, (NAMES.length - rank) * 1000, [], { className: rank === 0 ? "film" : "person" });
});

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

describe("the result image", () => {
  it("is a PNG of the player's result once their game is over, kept a week, its headers saying nothing of the initials", async () => {
    const { day, player } = await playDaily(NAMES.slice(0, 2), 3);
    endGame();
    const res = await request(dailyResultImagePath(day, player.friend_code));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=604800");
    expect([...res.headers].map(([name, value]) => `${name}: ${value}`).join("\n")).not.toMatch(/BB/);
    expect([...new Uint8Array(await res.arrayBuffer()).slice(0, 4)]).toEqual(PNG_SIGNATURE);
  });

  it("shows the Daily's number, a face-down tile per initial, the count and the streak, and never the initials nor a name found", async () => {
    const { day, player } = await playDaily(NAMES, 3);
    endGame();
    const result = await loadSharedResult(shareEnv, { playerId: player.id, day }, Date.now());
    expect(result).toEqual({ day, initialsCount: 2, count: 3, streak: 4 });
    const svg = buildResultImageSvg(result, "initle.test");
    for (const text of [`Initle #${day}`, "3 names", "4-day streak", "initle.test"]) expect(svg).toContain(text);
    expect(svg.match(/>\?<\/text>/g)).toHaveLength(2);
    // The Daily is BB: no B in any of the image's text.
    expect(svg.replace(/<[^>]*>/g, "")).not.toMatch(/B/);
    for (const name of NAMES) for (const word of name.split(" ")) expect(svg).not.toContain(word);
  });

  it("says 1 name and 0 names", async () => {
    const one = await playDaily(NAMES.slice(0, 1));
    const none = await playDaily([]);
    endGame();
    const svgOf = async (game: typeof one) => buildResultImageSvg(await loadSharedResult(shareEnv, { playerId: game.player.id, day: game.day }, Date.now()), "initle.test");
    expect(await svgOf(one)).toContain(">1 name<");
    expect(await svgOf(none)).toContain(">0 names<");
  });

  it("is drawn once: the next fetch of the same result reads nothing", async () => {
    const { day, player } = await playDaily(NAMES.slice(0, 1));
    endGame();
    const path = dailyResultImagePath(day, player.friend_code);
    const first = await request(path);
    expect(first.status).toBe(200);
    const drawn = await first.arrayBuffer();
    const counting = countingDb(env.DB);
    const again = await request(path, {}, { ...shareEnv, DB: counting.db });
    expect(again.status).toBe(200);
    expect(await again.arrayBuffer()).toEqual(drawn);
    expect(counting.trips.n).toBe(0);
  });

  it("is a 404 while the game is being played, for a player who didn't play, and for no player; a 400 for a bad path", async () => {
    const { day, player } = await playDaily(NAMES.slice(0, 1));
    expect((await request(dailyResultImagePath(day, player.friend_code))).status).toBe(404);
    endGame();
    const { player: other } = await makePlayer("Watcher");
    expect((await request(dailyResultImagePath(day, other.friend_code))).status).toBe(404);
    expect((await request(dailyResultImagePath(day, "ZZZZZZ"))).status).toBe(404);
    expect((await request(`/api/daily/result-images/0/${player.friend_code}`)).status).toBe(400);
    expect((await request(`/api/daily/result-images/${day}/nope`)).status).toBe(400);
  });
});

describe("the shared result's link", () => {
  const assetsEnv = { ...shareEnv, ASSETS: { fetch: async () => new Response(APP_PAGE, { headers: { "content-type": "text/html" } }) } } as unknown as Env;
  const metaOf = (html: string, key: string) => html.match(new RegExp(`(?:property|name)="${key}" content="([^"]*)"`))?.[1];

  it("is the app's page, previewed by the result's image and titled with the Daily's number", async () => {
    const link = sharedDailyResultPath("ABC234", 61);
    const html = await (await request(link, {}, assetsEnv)).text();
    // Each tag is exactly the Daily's number or the result's path: the page never reads the initials.
    expect(metaOf(html, "og:image")).toBe(`${ORIGIN}${dailyResultImagePath(61, "ABC234")}`);
    expect(metaOf(html, "twitter:image")).toBe(`${ORIGIN}/api/daily/result-images/61/ABC234`);
    expect(metaOf(html, "og:title")).toBe("Initle #61");
    expect(metaOf(html, "og:url")).toBe(`${ORIGIN}/f/ABC234?daily=61`);
  });

  it("leaves a plain friend link, or one naming no valid Daily, previewed as the app", async () => {
    for (const link of ["/f/ABC234", "/f/ABC234?daily=zero", "/f/abc?daily=61", "/daily?daily=61"]) {
      const html = await (await request(link, {}, assetsEnv)).text();
      expect(metaOf(html, "og:image"), link).toBe(`${ORIGIN}/og.png`);
    }
  });
});
