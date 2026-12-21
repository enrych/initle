// A Web Push service: records each push it is sent. "/gone" answers 410, as for an expired subscription. Each test
// has one of its own, on its own port: a subscription names its push service, so the Worker needs no setting for it.
import { expect } from "@playwright/test";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { listenOnFreePort, readBody, stop } from "./http";

export const GONE_PATH = "/gone";

export type PushHit = { path: string; headers: IncomingHttpHeaders; body: Uint8Array };
export type PushStub = {
  url: string;
  hits: (path: string) => PushHit[];
  /** The n-th push (0-based) delivered to `path`, once it arrives. */
  nextPush: (path: string, n: number) => Promise<PushHit>;
  /** Gives pushes of requests already answered time to arrive, before checking that none did. */
  waitForStrayPushes: () => Promise<void>;
};

/** The Worker sends pushes in the background (waitUntil), after answering: a push that should not exist can only be
 * ruled out by waiting this long for it. */
const STRAY_PUSH_WINDOW_MS = 1_000;

export async function startPush(): Promise<{ stub: PushStub; stop: () => Promise<void> }> {
  const received: PushHit[] = [];
  const server = createServer(async (req, res) => {
    received.push({ path: req.url!, headers: req.headers, body: new Uint8Array(await readBody(req)) });
    // Connection: close, so the Worker never reuses an idle socket. Pushes here can be about 5 s apart, which is
    // Node's keepAliveTimeout: the stand-in could close the pooled socket just as the Worker sent the next push on it,
    // and that push would be lost ("Network connection lost").
    res.writeHead(req.url === GONE_PATH ? 410 : 201, { connection: "close" }).end();
  });
  const port = await listenOnFreePort(server);
  const hits = (path: string) => received.filter((hit) => hit.path === path);
  const nextPush = async (path: string, n: number) => {
    await expect.poll(() => hits(path).length, { message: `push #${n + 1} to ${path}`, timeout: 8_000 }).toBeGreaterThan(n);
    return hits(path)[n];
  };
  const waitForStrayPushes = () => new Promise<void>((done) => setTimeout(done, STRAY_PUSH_WINDOW_MS));
  return { stub: { url: `http://localhost:${port}`, hits, nextPush, waitForStrayPushes }, stop: () => stop(server) };
}
