// The local Workers the suites run against, one per configuration, and the stand-ins they call.
import { randomBytes } from "node:crypto";

const PORT_BASE = Number(process.env.E2E_PORT_BASE) || 8800;

export const WORKER_PORTS = {
  /** Every feature on, push and Google against stand-ins: most suites. */
  default: PORT_BASE,
  /** PostHog on (stand-in): the analytics suites, one at a time, since they count every event it receives. */
  analytics: PORT_BASE + 1,
  /** No PROGRESS_SECRET: sign-in fails closed. */
  nosecret: PORT_BASE + 2,
  /** MAINTENANCE=writes. */
  maintenance: PORT_BASE + 3,
  /** No VAPID key: nothing offers notifications. */
  novapid: PORT_BASE + 4,
} as const;
export type WorkerName = keyof typeof WORKER_PORTS;
export const WORKER_NAMES = Object.keys(WORKER_PORTS) as WorkerName[];

export const STUB_PORTS = {
  google: PORT_BASE + 10,
  analyticsGoogle: PORT_BASE + 11,
  posthog: PORT_BASE + 12,
  /** A push endpoint nobody listens on. */
  deadPush: PORT_BASE + 14,
  /** The no-secret Worker's PostHog host: it has no POSTHOG_KEY, so this must hear nothing. */
  noKeyPosthog: PORT_BASE + 15,
  /** The no-secret Worker's Google: its sign-in never gets as far as asking it. */
  noSecretGoogle: PORT_BASE + 16,
} as const;

export const INSPECTOR_PORT_BASE = PORT_BASE + 100;

/**
 * The instant the test Workers' calendar stands still at (TEST_NOW): every date they compute (today's Daily, streaks,
 * boards) is this one's, however long the run takes. Noon UTC, so every time zone is within a day of it.
 */
export const TEST_NOW = "2026-12-15T12:00:00.000Z";

/** Game timers on the test Workers (a room's, a Solo game's) run this many times faster (TEST_TIME_SCALE). */
export const TIME_SCALE = 5;

/** Where the test Workers email feedback (FEEDBACK_TO). wrangler dev's local email binding only logs what it is sent. */
export const FEEDBACK_RECIPIENT = "owner@initle.test";

export const WORKERS_DIR = "e2e/.workers";
export const workerDir = (name: WorkerName) => `${WORKERS_DIR}/${name}`;
/**
 * A copy of the local state every Worker starts with (the schema, the names seed, the playable initials) that no
 * Worker ever opens: what the seed holds is read from here, at any time.
 */
export const SEEDED_STATE_DIR = `${WORKERS_DIR}/seeded/state`;
export const workerUrl = (name: WorkerName) => `http://localhost:${WORKER_PORTS[name]}`;

// Global setup seeds the maintenance Worker's one player before the Worker starts (no other process may write a
// Worker's D1 once it runs). Set in the runner's process, which every test process inherits it from.
process.env.E2E_MAINT_TOKEN ??= randomBytes(16).toString("hex");
export const MAINTENANCE_PLAYER_TOKEN = process.env.E2E_MAINT_TOKEN;
