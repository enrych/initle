// Runs once before the projects' webServers start their Workers: builds the web app, and gives every Worker
// configuration a fresh local D1 (migrated, seeded) and its settings file. Returns the teardown that fails the run
// on any 5xx in the Workers' logs.
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { PORTS, TIME_SCALE, WORKERS_DIR, type WorkerName } from "../playwright.config";

const run = promisify(execFile);
const dir = (name: WorkerName) => `${WORKERS_DIR}/${name}`;

async function sh(cwd: string, cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  try {
    await run(cmd, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
    throw new Error(`${cmd} ${args.join(" ")} (in ${cwd}) failed:\n${stdout}${stderr}`);
  }
}

/** A throwaway VAPID key pair per run: the raw public key and the private scalar, base64url. */
function vapid() {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
  return { VAPID_PUBLIC_KEY: pub.toString("base64url"), VAPID_PRIVATE_KEY: jwk.d! };
}

/** Each Worker's settings (wrangler --env-file: values stay out of the command line and the log). */
function settings(): Record<WorkerName, Record<string, string>> {
  const google = (port: number) => ({
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
    GOOGLE_AUTH_URL: `http://localhost:${port}/auth`,
    GOOGLE_TOKEN_URL: `http://localhost:${port}/token`,
  });
  // Daily/Solo progress tokens are HMAC-signed: a throwaway key per run (production sets the PROGRESS_SECRET secret).
  // TEST_TIME_SCALE divides every room timer; it exists only here, never in wrangler.jsonc.
  const full = { ...vapid(), PROGRESS_SECRET: randomBytes(32).toString("hex"), PUSH_ALLOW_HTTP: "1", TEST_TIME_SCALE: String(TIME_SCALE) };
  return {
    default: { ...full, ...google(PORTS.google) },
    analytics: { ...full, ...google(PORTS.analyticsGoogle), POSTHOG_HOST: `http://localhost:${PORTS.posthog}`, POSTHOG_KEY: "test" },
    // Fail closed: no PROGRESS_SECRET (a file of its own, so a local .dev.vars can't supply one). No POSTHOG_KEY
    // either, but a PostHog host: analytics must send nothing.
    nosecret: { POSTHOG_HOST: `http://localhost:${PORTS.noKeyPosthog}` },
    // The maintenance switch (#93).
    maintenance: { MAINTENANCE: "writes", PROGRESS_SECRET: randomBytes(32).toString("hex") },
    // A key and the real PostHog host, but served on localhost, not PRODUCTION_HOST: analytics must send nothing (#53).
    realhost: { PROGRESS_SECRET: randomBytes(32).toString("hex"), POSTHOG_HOST: "https://eu.i.posthog.com", POSTHOG_KEY: "test" },
  };
}

/** The maintenance Worker's one existing player (no other process may touch a Worker's D1 once it runs, #77). */
function maintenanceSeed() {
  const hash = createHash("sha256").update(process.env.E2E_MAINT_TOKEN!).digest("hex");
  return (
    "INSERT INTO players (id, account_id, friend_code, name, avatar, created_at, last_seen_at) " +
    "VALUES (1, '01890000-0000-7000-8000-000000000001', 'MANTAB', 'Known', '🦊', 1, 1); " +
    `INSERT INTO devices (token_hash, player_id, created_at) VALUES ('${hash}', 1, 1);`
  );
}

/**
 * "About this" blurbs (#92; the seed has none): every puzzle gets one, long enough to fold ("More") in Movies, except
 * Idioms, which keeps none (about.spec.ts plays both), bar any Idioms puzzle that is a Daily of yesterday, today or
 * tomorrow (UTC): every Daily has one.
 */
const ABOUT_SEED =
  "UPDATE puzzles SET about = CASE pack_id " +
  "WHEN 'movies' THEN 'Test blurb for ' || id || '. Written in our own words, it tells you a little more about the film once the round is over, folded to two lines on a phone until you tap More.' " +
  "ELSE 'Test blurb for ' || id || '. Shown under the answer once the puzzle ends.' END " +
  "WHERE pack_id <> 'idioms' OR daily_date BETWEEN date('now', '-1 day') AND date('now', '+1 day');";

/** Each Worker's settings file and local state: the schema as the deploy creates it, migrated once and copied. */
async function prepare(env: Record<WorkerName, Record<string, string>>) {
  const names = Object.keys(env) as WorkerName[];
  for (const name of names) {
    mkdirSync(dir(name), { recursive: true });
    writeFileSync(`${dir(name)}/.env`, Object.entries(env[name]).map(([k, v]) => `${k}=${v}\n`).join(""));
  }
  const persist = (name: WorkerName) => ["--local", "--persist-to", `../../${dir(name)}/state`];
  await sh("apps/server", "npx", ["wrangler", "d1", "migrations", "apply", "DB", ...persist("default")]);
  await sh("apps/server", "npx", ["wrangler", "d1", "execute", "DB", ...persist("default"), "--command", ABOUT_SEED]);
  for (const name of names) if (name !== "default") cpSync(`${dir("default")}/state`, `${dir(name)}/state`, { recursive: true });
  await sh("apps/server", "npx", ["wrangler", "d1", "execute", "DB", ...persist("maintenance"), "--command", maintenanceSeed()]);
}

/**
 * The 5xx answers in the default and analytics Workers' logs (the no-secret and maintenance Workers' 503s are their
 * point), and for the report every 5xx and Worker error with the 12 lines after it (where its stack is).
 */
function serverErrors() {
  let count = 0;
  const context: string[] = [];
  for (const name of ["default", "analytics"] as const) {
    const log = `${dir(name)}/worker.log`;
    if (!existsSync(log)) continue;
    // PostHog stand-in noise (it isn't listening between analytics tests) left out.
    const lines = readFileSync(log, "utf8")
      .replace(/\x1b\[[0-9;]*m/g, "")
      .split("\n")
      .filter((l) => !l.includes("posthog capture failed"));
    lines.forEach((line, i) => {
      const is5xx = /\] [A-Z]+ [^ ]+ 5[0-9]{2} /.test(line);
      if (is5xx) count++;
      if (is5xx || line.includes("ERROR")) context.push(`${log}:${i + 1}\n${lines.slice(i, i + 13).join("\n")}`);
    });
  }
  return { count, context: context.join("\n--\n").split("\n").slice(0, 200).join("\n") };
}

export default async function globalSetup() {
  const started = Date.now();
  rmSync(WORKERS_DIR, { recursive: true, force: true });
  const env = settings();
  await Promise.all([
    process.env.E2E_SKIP_BUILD ? null : sh("apps/web", "npx", ["vite", "build"], { ...process.env, VITE_ADSENSE_CLIENT: "off" }),
    prepare(env),
  ]);
  console.log(`e2e setup: build and ${Object.keys(env).length} databases in ${((Date.now() - started) / 1000).toFixed(1)} s`);

  // The Workers never answer 5xx in these suites: a 500 that a test happened to tolerate, say on a background
  // request, still fails the run.
  return () => {
    const { count, context } = serverErrors();
    if (count) throw new Error(`The Worker answered 5xx ${count} times. Every 5xx and Worker error in its log:\n\n${context}`);
  };
}
