import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

type Sent = { path: string; headers: Headers };

type Reply = { status?: number; bookmark?: string; token?: string; body?: unknown; answered?: Promise<void> };

/**
 * Load the HTTP modules fresh (it reads the saved bookmark at load) with a fetch that answers `replies` in order, each
 * once its `answered` settles, if it has one.
 */
async function load(replies: Reply[]) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      sent.push({ path, headers: new Headers(init.headers) });
      const r = replies.shift() ?? {};
      await r.answered;
      const headers = new Headers({ ...(r.bookmark ? { "x-d1-bookmark": r.bookmark } : {}), ...(r.token ? { "x-initle-token": r.token } : {}) });
      return new Response(r.body === undefined ? "{}" : JSON.stringify(r.body), { status: r.status ?? 200, headers });
    }),
  );
  vi.resetModules();
  const http = await import("../src/shared/api/http");
  return { sent, bookmark: http, api: { ...http, api: (await import("../src/shared/api/api")).api } };
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("apiFetch", () => {
  it("sends back the newest bookmark it has seen, never an older one", async () => {
    const { sent, bookmark } = await load([{ bookmark: "0000000a" }, { bookmark: "00000005" }, {}]);
    await bookmark.apiFetch("/api/a");
    await bookmark.apiFetch("/api/b");
    await bookmark.apiFetch("/api/c");
    expect(sent[0]!.headers.get("x-d1-bookmark")).toBeNull();
    expect(sent[1]!.headers.get("x-d1-bookmark")).toBe("0000000a");
    expect(sent[2]!.headers.get("x-d1-bookmark")).toBe("0000000a");
    expect(sessionStorage.getItem("initle.d1-bookmark")).toBe("0000000a");
  });

  it("sends the time zone and the platform", async () => {
    const { sent, bookmark } = await load([{}]);
    await bookmark.apiFetch("/api/a");
    expect(sent[0]!.headers.get("x-time-zone")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(sent[0]!.headers.get("x-initle-platform")).toBe("web");
  });
});

describe("request", () => {
  it("returns the JSON body", async () => {
    const { api } = await load([{ body: { code: "BCDF" } }]);
    await expect(api.request("/api/x")).resolves.toEqual({ code: "BCDF" });
  });
  it("throws the server's message on an error status", async () => {
    const { api } = await load([{ status: 400, body: { error: "Pick a name." } }]);
    await expect(api.request("/api/x")).rejects.toThrow("Pick a name.");
  });
  it("keeps the error's code, for the errors a client reacts to", async () => {
    const { api } = await load([{ status: 429, body: { error: "Too many new players.", code: "TOO_MANY_PLAYERS" } }]);
    await expect(api.request("/api/x")).rejects.toMatchObject({ status: 429, code: "TOO_MANY_PLAYERS", message: "Too many new players." });
  });
  it("throws a generic message when the error has none", async () => {
    const { api } = await load([{ status: 503, body: {} }]);
    await expect(api.request("/api/x")).rejects.toThrow("Request failed (503)");
  });
  it("throws an offline message when the network fails", async () => {
    const { api } = await load([]);
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("network")));
    await expect(api.request("/api/x")).rejects.toThrow("You seem to be offline.");
  });
  it("gives up on a request that takes too long", async () => {
    const { api } = await load([]);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_path: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
    const pending = api.request("/api/x");
    const failed = expect(pending).rejects.toThrow("The server is taking too long. Try again.");
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    vi.useRealTimers();
  });
  it("sends this device's token on calls made as the player", async () => {
    const { sent, api } = await load([{ body: { code: "BCDF" } }]);
    await api.api.createRoom();
    const token = JSON.parse(localStorage.getItem("initle:identity")!).token;
    expect(sent[0]!.headers.get("x-initle-token")).toBe(token);
    expect(sent[0]!.headers.get("content-type")).toBe("application/json");
  });
});

describe("the player's token", () => {
  const SIGNED = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhIn0.c2lnbmVk";
  const OTHER_SIGNED = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJiIn0.c2lnbmVk";
  const savedToken = () => JSON.parse(localStorage.getItem("initle:identity")!).token;

  it("is the one the server hands back, from then on", async () => {
    const { sent, api } = await load([{ token: SIGNED }, {}]);
    await api.call("/api/me");
    await api.call("/api/me");
    expect(sent[0]!.headers.get("x-initle-token")).not.toBe(SIGNED);
    expect(sent[1]!.headers.get("x-initle-token")).toBe(SIGNED);
    expect(savedToken()).toBe(SIGNED);
  });

  it("isn't replaced by an answer to a request sent with a token the device has since dropped", async () => {
    let answer!: () => void;
    const { api } = await load([{ token: SIGNED }, { token: OTHER_SIGNED, answered: new Promise((resolve) => (answer = resolve)) }]);
    await api.call("/api/me");
    const late = api.call("/api/me");
    const { resetIdentity } = await import("../src/shared/player/identity");
    const fresh = resetIdentity().token;
    answer();
    await late;
    expect(savedToken()).toBe(fresh);
  });

  it("is waited for: a new device sends its first call alone, and the rest with the token it was handed", async () => {
    let answer!: () => void;
    const { sent, api } = await load([{ token: SIGNED, answered: new Promise((resolve) => (answer = resolve)) }, {}, {}]);
    const calls = [api.call("/api/me"), api.call("/api/leaderboard"), api.call("/api/friends")];
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent).toHaveLength(1);
    answer();
    await Promise.all(calls);
    expect(sent.slice(1).map((s) => s.headers.get("x-initle-token"))).toEqual([SIGNED, SIGNED]);
  });
});
