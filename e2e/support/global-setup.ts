// Runs once before the projects' webServers start their Workers: builds the web app, and gives every Worker
// configuration a fresh local D1 (migrated, seeded) and its settings file. Returns the teardown that fails the run on
// any 5xx in the Workers' logs.
import { dateDay, dayDate, uuidv7 } from "@initle/core";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { googleSettings } from "./stubs/google";
import { POSTHOG_KEY } from "./stubs/posthog";
import { SEEDED_PLAYERS, type SeededPlayer } from "./seeded-players";
import { FEEDBACK_RECIPIENT, MAINTENANCE_PLAYER_TOKEN, STUB_PORTS, TEST_NOW, TIME_SCALE, WORKER_NAMES, WORKERS_DIR, workerDir, type WorkerName } from "./workers";

type Settings = Record<string, string>;

/** The Workers whose logs must show no 5xx: the no-secret and maintenance Workers' 503s are their point. */
const WORKERS_WITHOUT_5XX: WorkerName[] = ["default", "analytics", "novapid"];
const REQUEST_LINE = /\] [A-Z]+ [^ ]+ [0-9]{3} /;
const SERVER_ERROR_LINE = /\] [A-Z]+ [^ ]+ 5[0-9]{2} /;
/** Lines of a Worker's log reported after each error: where its stack is. */
const ERROR_CONTEXT_LINES = 13;
const REPORT_MAX_LINES = 200;

export default async function globalSetup() {
  const started = Date.now();
  rmSync(WORKERS_DIR, { recursive: true, force: true });
  const settings = buildSettings();
  await Promise.all([process.env.E2E_SKIP_BUILD ? null : buildWebApp(), prepareDatabases(settings)]);
  console.log(`e2e setup: build and ${WORKER_NAMES.length} databases in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  return failOnServerErrors;
}

/** Each Worker's settings (wrangler --env-file: values stay out of the command line and the log). */
function buildSettings(): Record<WorkerName, Settings> {
  // Players' tokens and a sign-in's cookies are HMAC-signed: throwaway keys per run (production sets the
  // PLAYER_TOKEN_SECRET and PROGRESS_SECRET secrets). Every Worker needs the first: without it no request is anyone.
  // TEST_TIME_SCALE divides every game timer and TEST_NOW pins the calendar; both exist only here, never in
  // wrangler.jsonc.
  const players = { PLAYER_TOKEN_SECRET: newSecret() };
  const testing = { ...players, PROGRESS_SECRET: newSecret(), PUSH_ALLOW_HTTP: "1", TEST_TIME_SCALE: String(TIME_SCALE), TEST_NOW, FEEDBACK_TO: FEEDBACK_RECIPIENT };
  const full = { ...newVapidKeys(), ...testing };
  return {
    default: { ...full, ...googleSettings(STUB_PORTS.google) },
    analytics: { ...full, ...googleSettings(STUB_PORTS.analyticsGoogle), POSTHOG_HOST: `http://localhost:${STUB_PORTS.posthog}`, POSTHOG_KEY },
    // Fail closed: Google sign-in configured, but no PROGRESS_SECRET (a file of its own, so a local .dev.vars can't
    // supply one). No POSTHOG_KEY either, but a PostHog host: analytics must send nothing.
    nosecret: { ...players, ...googleSettings(STUB_PORTS.noSecretGoogle), POSTHOG_HOST: `http://localhost:${STUB_PORTS.noKeyPosthog}`, TEST_NOW },
    maintenance: { ...players, MAINTENANCE: "writes", PROGRESS_SECRET: newSecret(), TEST_NOW },
    // wrangler.jsonc sets the production public key: blanked, the Worker serves none.
    novapid: { ...testing, VAPID_PUBLIC_KEY: "" },
  };
}

const newSecret = () => randomBytes(32).toString("hex");

/** A throwaway VAPID key pair per run: the raw public key and the private scalar, base64url. */
function newVapidKeys() {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
  return { VAPID_PUBLIC_KEY: publicKey.toString("base64url"), VAPID_PRIVATE_KEY: jwk.d! };
}

const buildWebApp = () => run("apps/web", ["exec", "vite", "build"]);

/**
 * Each Worker's settings file and local state: the schema as the deploy creates it and the names seed, migrated once
 * and copied. The default Worker's seeded players come with the Dailies their streaks were played on.
 */
async function prepareDatabases(settings: Record<WorkerName, Settings>) {
  for (const name of WORKER_NAMES) writeSettingsFile(name, settings[name]);
  await wrangler(["d1", "migrations", "apply", "DB", ...localState("default")]);
  await wrangler(["d1", "execute", "DB", ...localState("default"), "--file", NAMES_SEED]);
  await wrangler(["d1", "execute", "DB", ...localState("default"), "--command", "UPDATE settings SET value = 'true' WHERE name = 'typo_suggestions_enabled'"]);
  for (const name of WORKER_NAMES) if (name !== "default") cpSync(`${workerDir("default")}/state`, `${workerDir(name)}/state`, { recursive: true });
  await wrangler(["d1", "execute", "DB", ...localState("maintenance"), "--command", maintenancePlayerSeed()]);
  const players = Object.values(SEEDED_PLAYERS);
  await wrangler(["d1", "execute", "DB", ...localState("default"), "--command", [...streakDates(players).map(dailySeed), ...players.map(playerSeed)].join(" ")]);
}

function writeSettingsFile(name: WorkerName, settings: Settings) {
  mkdirSync(workerDir(name), { recursive: true });
  writeFileSync(`${workerDir(name)}/.env`, Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join(""));
}

/** The names index's seed, as `pnpm dev` loads it; relative to apps/server, where wrangler runs. */
const NAMES_SEED = "seeds/names.sql";

/** A Worker's local state, relative to apps/server. */
const localStateDirectory = (name: WorkerName) => `../../${workerDir(name)}/state`;
const localState = (name: WorkerName) => ["--local", "--persist-to", localStateDirectory(name)];
const wrangler = (args: string[]) => run("apps/server", ["exec", "wrangler", ...args]);

/** The maintenance Worker's one existing player, named "Known". */
const maintenancePlayerSeed = () => playerSeed({ token: MAINTENANCE_PLAYER_TOKEN, friendCode: "MANTAB", name: "Known", timeZone: null, streak: null });

/**
 * A player and their device, as SQL: a device from before signed tokens, its random token stored hashed in `devices`,
 * so the suites play through handing such a device its signed token. `wrangler d1 execute` takes no bound parameters: every value here is made by the
 * suites (hex, a UUID, a number, a constant of theirs), never read from outside.
 */
function playerSeed(player: SeededPlayer) {
  const tokenHash = createHash("sha256").update(player.token).digest("hex");
  const now = Date.now();
  const accountId = uuidv7(now);
  const text = (value: string | null) => (value === null ? "NULL" : `'${value}'`);
  const games = datesPlayed(player).map(
    (date) => `INSERT INTO daily_games (player_id, daily_date, started_at) SELECT id, '${date}', ${Date.parse(`${date}T00:00:00Z`)} FROM players WHERE account_id = '${accountId}';`,
  );
  // players.avatar is NOT NULL until #156 drops it; nothing reads it.
  return (
    "INSERT INTO players (account_id, friend_code, name, avatar, time_zone, created_at, last_seen_at) " +
    `VALUES ('${accountId}', '${player.friendCode}', '${player.name}', '', ${text(player.timeZone)}, ${now}, ${now}); ` +
    `INSERT INTO devices (token_hash, player_id, created_at) SELECT '${tokenHash}', id, ${now} FROM players WHERE account_id = '${accountId}'; ` +
    games.join(" ")
  );
}

/** The dates of a seeded player's streak: its days, up to the last. */
function datesPlayed({ streak }: SeededPlayer): string[] {
  if (streak === null) return [];
  const lastDay = dateDay(streak.lastDailyDate);
  return Array.from({ length: streak.days }, (_, k) => dayDate(lastDay - streak.days + 1 + k));
}

const streakDates = (players: SeededPlayer[]) => [...new Set(players.flatMap(datesPlayed))];

/**
 * The Daily of `date`, as the Worker's draw would write it: playable initials (enough well-known entities, by the
 * settings) not yet a Daily, the first by id so every run plays the same.
 */
const dailySeed = (date: string) =>
  `INSERT INTO dailies (daily_date, initials_id) SELECT '${date}', i.id FROM initials i WHERE NOT EXISTS (SELECT 1 FROM dailies d WHERE d.initials_id = i.id) AND ` +
  "(SELECT COUNT(DISTINCT a.entity_id) FROM live_entity_aliases a JOIN entities e ON e.id = a.entity_id WHERE a.initials_id = i.id " +
  "AND e.wikipedia_views >= (SELECT CAST(value AS INTEGER) FROM settings WHERE name = 'well_known_min_views')) >= " +
  "(SELECT CAST(value AS INTEGER) FROM settings WHERE name = 'playable_min_well_known') ORDER BY i.id LIMIT 1;";

const exec = promisify(execFile);

async function run(cwd: string, args: string[]): Promise<string> {
  try {
    return (await exec("pnpm", args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (e) {
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
    throw new Error(`pnpm ${args.join(" ")} (in ${cwd}) failed:\n${stdout}${stderr}`);
  }
}

/** The Workers never answer 5xx in these suites: a 500 that a test happened to tolerate, say on a background
 * request, still fails the run. */
function failOnServerErrors() {
  const logs = WORKERS_WITHOUT_5XX.map(readWorkerLog).filter((log) => log !== null);
  const unreadable = logs.filter((log) => log.requests === 0).map((log) => log.path);
  if (unreadable.length) throw new Error(`No request lines recognised in ${unreadable.join(", ")}: has wrangler's log format changed?`);
  const errors = logs.flatMap((log) => log.errors);
  const serverErrors = errors.filter((error) => error.is5xx).length;
  if (!serverErrors) return;
  const report = errors.map((error) => error.context).join("\n--\n").split("\n").slice(0, REPORT_MAX_LINES).join("\n");
  throw new Error(`The Worker answered 5xx ${serverErrors} times. Every 5xx and Worker error in its log:\n\n${report}`);
}

/** A Worker's log: how many request lines it has, and every 5xx answer and Worker error with the lines after it. */
function readWorkerLog(name: WorkerName) {
  const path = `${workerDir(name)}/worker.log`;
  if (!existsSync(path)) return null;
  // The PostHog stand-in isn't listening between analytics tests: its failures are not the Worker's.
  const lines = readFileSync(path, "utf8")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n")
    .filter((line) => !line.includes("posthog capture failed"));
  const requests = lines.filter((line) => REQUEST_LINE.test(line)).length;
  const errors = lines.flatMap((line, i) => {
    const is5xx = SERVER_ERROR_LINE.test(line);
    if (!is5xx && !line.includes("ERROR")) return [];
    return [{ is5xx, context: `${path}:${i + 1}\n${lines.slice(i, i + ERROR_CONTEXT_LINES).join("\n")}` }];
  });
  return { path, requests, errors };
}
