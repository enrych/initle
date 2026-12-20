// Shared fixtures and helpers for the e2e suites.
//
// Each e2e person is their own client, as on the real site: a distinct CF-Connecting-IP. Without it every test
// shares one local IP (wrangler dev fills the header in) and runs into the per-IP limit on new accounts (#44, #20).
// Cloudflare's edge always sets this header itself; wrangler dev passes a client's value through. So:
// - `fetch` here: a request carrying a device token comes from that device's own IP, unless the test set one;
// - `WebSocket` here: each socket (room seat) is a client of its own;
// - the `newContext` fixture: every browser context is a device on its own IP (or `clientIp`).
import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";

/** Stand-in ports of the project's Worker (playwright.config.ts). */
export type Ports = { google?: number; posthog?: number; push?: number; deadPush?: number };
export type TestOptions = { ports: Ports };

// ---------- Clients ----------

const ipFrom = (b: Uint8Array) => `10.${b[0]}.${b[1]}.${b[2]}`;
/** A fresh client IP. */
export const clientIp = () => ipFrom(randomBytes(3));
/** The client IP of the device holding `token` (stable for that token). */
export const ipForToken = (token: string) => ipFrom(createHash("sha256").update(token).digest());
/** A new device token. */
export const newToken = (bytes = 16) => randomBytes(bytes).toString("hex");

/** Node fetch, as the device holding the request's token. */
export const fetch: typeof globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  const token = headers.get("x-initle-token");
  if (!token || headers.has("cf-connecting-ip")) return globalThis.fetch(input, init);
  headers.set("cf-connecting-ip", ipForToken(token));
  return globalThis.fetch(input, { ...init, headers });
};

/** Node WebSocket from a client of its own. */
export class WebSocket extends globalThis.WebSocket {
  constructor(url: string | URL, options?: unknown) {
    // Node's (undici's) WebSocket takes headers in its second argument.
    super(url, (options ?? { headers: { "cf-connecting-ip": clientIp() } }) as string[]);
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `cond` must hold; fails the test with `msg`. */
export function assert(cond: unknown, msg: string): asserts cond {
  expect(cond, msg).toBeTruthy();
}

// ---------- Accounts ----------

export type ApiPlayer = { name: string; token: string; id: string; me: any };

/** A player made over HTTP: a fresh token and its profile. */
export async function createPlayer(baseURL: string, name: string, headers: Record<string, string> = {}): Promise<ApiPlayer> {
  const token = newToken();
  const res = await fetch(`${baseURL}/api/me`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-initle-token": token, ...headers },
    body: JSON.stringify({ name, avatar: "🦊" }),
  });
  const me = await res.json().catch(() => null);
  assert(res.ok && /^[A-Z0-9]{6,7}$/.test(me?.id ?? ""), `creating ${name}: ${res.status} ${JSON.stringify(me)}`);
  return { name, token, id: me.id, me };
}

/** Today's Daily answer, learnt the way a player would: a throwaway account fails it. */
export async function todaysAnswer(baseURL: string): Promise<string> {
  const { day } = await (await fetch(`${baseURL}/api/daily`)).json();
  const headers = { "content-type": "application/json", "x-initle-token": newToken(18) };
  let res: any = {};
  for (let i = 0; i < 10 && !res.done; i++) {
    res = await (await fetch(`${baseURL}/api/daily/guess`, { method: "POST", headers, body: JSON.stringify({ day, guess: `qqq zzz ${i}`, progress: res.progress }) })).json();
  }
  assert(res.answer, "couldn't learn today's answer " + JSON.stringify(res));
  return res.answer;
}

/** Local storage of a page: its player (friend code etc.) and identity. */
export const storedMe = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("initle:me") ?? "null"));
export const storedToken = (page: Page): Promise<string> => page.evaluate(() => JSON.parse(localStorage.getItem("initle:identity")!).token);

// ---------- Stand-ins ----------

function listen(server: Server, port: number | undefined, what: string) {
  if (!port) throw new Error(`this project's Worker has no ${what} stand-in (playwright.config.ts)`);
  return new Promise<void>((ok, no) => server.once("error", no).listen(port, ok));
}
async function stop(server: Server) {
  // Let requests the Worker sent just before the test ended (waitUntil) land here, not in the next test's stand-in.
  await sleep(500);
  server.close();
  server.closeAllConnections();
}
const body = (req: import("node:http").IncomingMessage) =>
  new Promise<Buffer>((ok) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => ok(Buffer.concat(chunks)));
  });

export type PostHogStub = { events: any[] };
export type GoogleStub = { user: string };
export type PushHit = { path: string; headers: IncomingHttpHeaders; body: Uint8Array };
export type PushStub = {
  url: string;
  received: PushHit[];
  hits: (path: string) => PushHit[];
  /** The n-th push (0-based) delivered to `path`, waiting up to 8 s. */
  nextPush: (path: string, n: number) => Promise<PushHit>;
};

type Fixtures = {
  /** A new browser context: a device on its own client IP (`clientIp` to pick it). Closed after the test. */
  newContext: (options?: BrowserContextOptions & { clientIp?: string }) => Promise<BrowserContext>;
  /** With SHOTS=1, a screenshot for review, attached to the report (after `settle` ms of animations); with
   * SHOTS_DIR=<dir>, also saved there as <name>.png. */
  shot: (page: Page, name: string, settle?: number) => Promise<void>;
  /** PostHog stand-in (POSTHOG_HOST): records every event it is sent; malformed captures become BAD_REQUEST. */
  posthog: PostHogStub;
  /** Google stand-in (GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL): /auth signs everyone in as `user`, unique to the test;
   * /token turns the code it is handed into the Google user id ("bad" and "wrong-aud" fail). */
  google: GoogleStub;
  /** Push service stand-in: records each push; "/gone" answers 410 (an expired subscription). */
  push: PushStub;
};

export const test = base.extend<TestOptions & Fixtures>({
  ports: [{}, { option: true }],

  newContext: async ({ _contextFactory }: any, use) => {
    // Playwright's own context factory (what the `context` fixture uses): video, tracing, closed after the test.
    await use(async ({ clientIp: ip = clientIp(), ...options } = {}) => {
      const { context: ctx }: { context: BrowserContext } = await _contextFactory(options);
      // Only the app's own /api requests get the header (the service worker leaves those alone): adding it to every
      // request would make cross-origin ones, like the fonts, fail CORS.
      await ctx.route(
        (url) => url.pathname.startsWith("/api/") && (url.hostname === "localhost" || url.hostname === "127.0.0.1"),
        (route) => route.continue({ headers: { ...route.request().headers(), "cf-connecting-ip": ip } }),
      );
      return ctx;
    });
  },

  shot: async ({}, use, testInfo) => {
    await use(async (page, name, settle = 0) => {
      const dir = process.env.SHOTS_DIR;
      if (!process.env.SHOTS && !dir) return;
      if (settle) await page.waitForTimeout(settle);
      const body = await page.screenshot();
      if (dir) writeFileSync(`${dir}/${name}.png`, body);
      if (process.env.SHOTS) await testInfo.attach(name, { body, contentType: "image/png" });
    });
  },

  posthog: async ({ ports }, use) => {
    const events: any[] = [];
    const server = createServer(async (req, res) => {
      const text = (await body(req)).toString();
      try {
        const json = JSON.parse(text);
        if (req.url !== "/batch/" || req.method !== "POST" || json.api_key !== "test" || !Array.isArray(json.batch)) throw new Error(`bad capture ${req.method} ${req.url} ${text}`);
        events.push(...json.batch);
        res.writeHead(200, { "content-type": "application/json" }).end('{"status":"Ok"}');
      } catch (e) {
        console.error(String(e));
        events.push({ event: "BAD_REQUEST" });
        res.writeHead(400).end();
      }
    });
    await listen(server, ports.posthog, "PostHog");
    await use({ events });
    await stop(server);
  },

  google: async ({ ports }, use) => {
    const user = `browser-${randomBytes(4).toString("hex")}`;
    const b64url = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://localhost");
      if (url.pathname === "/auth") {
        const back = new URL(url.searchParams.get("redirect_uri")!);
        back.search = new URLSearchParams({ code: user, state: url.searchParams.get("state")! }).toString();
        res.writeHead(302, { location: back.toString() }).end();
        return;
      }
      const form = new URLSearchParams((await body(req)).toString());
      const code = form.get("code") ?? "";
      if (url.pathname !== "/token" || form.get("client_secret") !== "test-secret" || !form.get("redirect_uri") || code === "bad") {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      const claims = { iss: "https://accounts.google.com", aud: code === "wrong-aud" ? "someone-else" : "test-client", sub: code, exp: Math.floor(Date.now() / 1000) + 600 };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id_token: `${b64url({ alg: "none" })}.${b64url(claims)}.x` }));
    });
    await listen(server, ports.google, "Google");
    await use({ user });
    await stop(server);
  },

  push: async ({ ports }, use) => {
    const received: PushHit[] = [];
    const server = createServer(async (req, res) => {
      received.push({ path: req.url!, headers: req.headers, body: new Uint8Array(await body(req)) });
      // Connection: close, so the Worker never reuses an idle socket. Pushes here can be about 5 s apart, which is
      // Node's keepAliveTimeout: the stub could close the pooled socket just as the Worker sent the next push on it
      // ("push: send failed [Error: Network connection lost.]", the push never arrives, #84).
      res.writeHead(req.url === "/gone" ? 410 : 201, { connection: "close" }).end();
    });
    await listen(server, ports.push, "push service");
    const hits = (path: string) => received.filter((h) => h.path === path);
    const nextPush = async (path: string, n: number) => {
      for (let i = 0; i < 160 && !hits(path)[n]; i++) await sleep(50);
      assert(hits(path)[n], `no push #${n + 1} to ${path} within 8 s`);
      return hits(path)[n];
    };
    await use({ url: `http://localhost:${ports.push}`, received, hits, nextPush });
    await stop(server);
  },
});

export { expect };
