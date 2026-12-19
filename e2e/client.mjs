// Each e2e person is their own client, as on the real site: a distinct CF-Connecting-IP. Without it every suite
// shares one local IP (wrangler dev fills the header in) and runs into the per-IP limit on new accounts (#44, #20).
// Cloudflare's edge always sets this header itself; wrangler dev passes a client's value through.
// Import for its side effect (Node fetch), and wrap Playwright browsers with distinctClients().
import { createHash, randomBytes } from "node:crypto";

const ipFrom = (bytes) => `10.${bytes[0]}.${bytes[1]}.${bytes[2]}`;
/** A fresh client IP. */
export const clientIp = () => ipFrom(randomBytes(3));
/** The client IP of the device holding `token` (stable for that token). */
export const ipForToken = (token) => ipFrom(createHash("sha256").update(token).digest());

// Node fetch: a request carrying a device token comes from that device's own IP, unless the test set one.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  const token = headers.get("x-initle-token");
  if (!token || headers.has("cf-connecting-ip")) return realFetch(input, init);
  headers.set("cf-connecting-ip", ipForToken(token));
  return realFetch(input, { ...init, headers });
};

// Node WebSocket (room seats): each socket is a client of its own.
const RealWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class extends RealWebSocket {
  constructor(url, options) {
    super(url, options ?? { headers: { "cf-connecting-ip": clientIp() } });
  }
};

/**
 * Every new Playwright context is a device on its own IP, or on `clientIp` when the test passes one.
 * Only the app's own /api requests get the header (the service worker leaves those alone): adding it to every
 * request would make cross-origin ones, like the fonts, fail CORS.
 */
export function distinctClients(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async ({ clientIp: ip = clientIp(), ...options } = {}) => {
    const ctx = await newContext(options);
    await ctx.route(
      (url) => url.pathname.startsWith("/api/") && (url.hostname === "localhost" || url.hostname === "127.0.0.1"),
      (route) => route.continue({ headers: { ...route.request().headers(), "cf-connecting-ip": ip } }),
    );
    return ctx;
  };
  return browser;
}
