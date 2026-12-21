// The plumbing every stand-in shares: a local HTTP server on the port its Worker calls.
import type { IncomingMessage, Server } from "node:http";

/** How long a stand-in stays up after its test: requests the Worker sent in the background (waitUntil) just before
 * the test ended land here, not in the next test's stand-in on the same port. */
const LATE_REQUEST_GRACE_MS = 500;

export function listen(server: Server, port: number | undefined, what: string) {
  if (!port) throw new Error(`this project's Worker has no ${what} stand-in (playwright.config.ts)`);
  return new Promise<void>((listening, failed) => server.once("error", failed).listen(port, listening));
}

export async function stop(server: Server) {
  await new Promise((done) => setTimeout(done, LATE_REQUEST_GRACE_MS));
  server.close();
  server.closeAllConnections();
}

export const readBody = (req: IncomingMessage) =>
  new Promise<Buffer>((done) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => done(Buffer.concat(chunks)));
  });
