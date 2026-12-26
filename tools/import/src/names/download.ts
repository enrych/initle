// Big downloads (dumps of gigabytes) by curl, the system's: it resumes a file where it stopped, gives up on a
// connection that stalls, and retries with backoff. A file counts as done only at the size the official host gives.
// Each file comes from whichever host has a free connection, at most its own number at a time: dumps.wikimedia.org
// answers 429 past two per client, mirrors take a few more.
import { execFile } from "node:child_process";
import { mkdir, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { pause } from "../pause";
import { USER_AGENT } from "./user-agent";

const run = promisify(execFile);

// A connection slower than this for STALL_SECONDS is dropped and resumed: mirrors sometimes hold one open, sending nothing.
const STALL_BYTES_PER_SECOND = 50_000;
const STALL_SECONDS = 60;
const ATTEMPTS = 20;
const RETRY_PAUSE_MS = 10_000;

/** A file to fetch: its path on every host, and where it goes. */
export type Download = { path: string; file: string };

/** A dumps host by its base URL, and how many connections it takes: the official one first (its sizes are the truth). */
export type Host = { base: string; connections: number };

/**
 * Fetch every file, each from the next host with a free connection; a file already whole isn't fetched again.
 * `onDownloaded` is called as each file is whole, while the others still download.
 */
export async function downloadAll(downloads: readonly Download[], hosts: readonly Host[], onDownloaded: (download: Download) => void): Promise<void> {
  const sizes = new Map<Download, number>();
  for (const download of downloads) sizes.set(download, await remoteSize(`${hosts[0]!.base}/${download.path}`));
  const queue = [...downloads];
  const failures: string[] = [];
  const connections = hosts.flatMap((host) => Array.from({ length: host.connections }, () => host));
  await Promise.all(
    connections.map(async (host) => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        try {
          await downloadFrom(next, sizes.get(next)!, host);
          onDownloaded(next);
        } catch (e) {
          failures.push((e as Error).message);
        }
      }
    }),
  );
  if (failures.length) throw new Error(`Downloads failed:\n${failures.join("\n")}`);
}

/** One file from one host, resumed until it reaches the official size. */
async function downloadFrom(download: Download, size: number, host: Host): Promise<void> {
  if ((await localSize(download.file)) === size) return;
  const url = `${host.base}/${download.path}`;
  if ((await remoteSize(url)) !== size) throw new Error(`${url} isn't the official file's size (${size} bytes): that mirror is behind.`);
  const part = `${download.file}.part`;
  await mkdir(dirname(part), { recursive: true });
  const started = Date.now();
  for (let attempt = 1; (await localSize(part)) !== size; attempt++) {
    if (attempt > ATTEMPTS) throw new Error(`${url}: still not whole after ${ATTEMPTS} attempts.`);
    if (attempt > 1) await pause(RETRY_PAUSE_MS * Math.min(attempt, 6));
    await curl(["-C", "-", "-o", part, url]).catch((e: Error) => console.error(`  ${url}: ${e.message.split("\n")[0]}; resuming`));
  }
  await rename(part, download.file);
  const seconds = (Date.now() - started) / 1000;
  console.log(`  ${download.file}: ${(size / 1e9).toFixed(2)} GB from ${new URL(host.base).host} in ${Math.round(seconds)} s`);
}

/** The size a host gives for a URL (its Content-Length), asked again after a pause while it's busy. */
async function remoteSize(url: string): Promise<number> {
  const { stdout } = await curl(["-I", "--retry", String(ATTEMPTS), "--retry-delay", String(RETRY_PAUSE_MS / 1000), url]);
  const length = /^content-length:\s*(\d+)/im.exec(stdout)?.[1];
  if (!length) throw new Error(`${url}: no Content-Length.`);
  return Number(length);
}

async function localSize(file: string): Promise<number | null> {
  try {
    return (await stat(file)).size;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

const curl = (args: string[]) =>
  run("curl", ["-sS", "-f", "-L", "-A", USER_AGENT, "--speed-limit", String(STALL_BYTES_PER_SECOND), "--speed-time", String(STALL_SECONDS), ...args], {
    maxBuffer: 1 << 20,
  });
