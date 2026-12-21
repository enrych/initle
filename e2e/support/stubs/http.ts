// The plumbing every stand-in shares: a local HTTP server on the port its Worker calls.
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";

/** How long a stand-in stays up after its test: requests the Worker sent in the background (waitUntil) just before
 * the test ended land here, not in the next test's stand-in on the same port. */
const LATE_REQUEST_GRACE_MS = 500;

export function listen(server: Server, port: number | undefined, what: string) {
  if (!port) throw new Error(`this project's Worker has no ${what} stand-in (playwright.config.ts)`);
  return new Promise<void>((listening, failed) => server.once("error", failed).listen(port, listening));
}

/** Listens on a port the OS picks, for a stand-in whose address the Worker learns per request (a push endpoint), not
 * from its settings: tests running at once each have their own. Its port. */
export async function listenOnFreePort(server: Server): Promise<number> {
  await new Promise<void>((listening, failed) => server.once("error", failed).listen(0, listening));
  return (server.address() as AddressInfo).port;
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
