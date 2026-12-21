// End-to-end tests: Playwright Test against local Workers (wrangler dev), one per configuration.
//
//   pnpm e2e                    every suite
//   pnpm e2e party friends      files matching these names
//   pnpm e2e -g "capped"        tests matching a title
//   pnpm e2e --project=nosecret one Worker configuration (only its Worker starts)
//
// Global setup (e2e/global-setup.ts) builds the web app once (E2E_SKIP_BUILD=1 reuses apps/web/dist), and gives each
// Worker a fresh local D1 and its settings. Each project's webServer then starts its Worker; its log is
// e2e/.workers/<name>/worker.log. Any 5xx in the default or analytics Worker's log fails the run (global teardown).
// Env: E2E_PORT_BASE (default 8800; every port derives from it), CHROME_PATH (Google Chrome: also runs the push
// subscribe test), SHOTS=1 (attach review screenshots to the report), SHOTS_DIR=<dir> (save them there too).
import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import type { TestOptions } from "./e2e/fixtures";

// One time zone for the browsers and the tests' own API calls (#91: the Daily is the player's local date's). Calls
// made without a page send no zone and get UTC's date, so the browsers are on UTC too.
process.env.TZ = "UTC";
// The maintenance Worker's one player, made before it starts. The config loads in every process; the first sets it.
process.env.E2E_MAINT_TOKEN ??= randomBytes(16).toString("hex");

const base = Number(process.env.E2E_PORT_BASE) || 8800;
export const PORTS = {
  /** The Worker most suites use: every feature on, push and Google against stand-ins. */
  default: base,
  /** PostHog on (stand-in): analytics suites only, one at a time (they count every event it sends). */
  analytics: base + 1,
  /** No PROGRESS_SECRET: Daily/Solo fail closed. */
  nosecret: base + 2,
  /** MAINTENANCE=writes. */
  maintenance: base + 3,
  /** A key and the real PostHog host, served on localhost: analytics must send nothing (#53). */
  realhost: base + 4,
  /** Stand-ins the Workers call. */
  google: base + 10,
  analyticsGoogle: base + 11,
  posthog: base + 12,
  push: base + 13,
  /** A push endpoint nobody listens on. */
  deadPush: base + 14,
  /** PostHog stand-in of the no-secret Worker, which has POSTHOG_HOST but no POSTHOG_KEY: it must hear nothing. */
  noKeyPosthog: base + 15,
} as const;
export type WorkerName = "default" | "analytics" | "nosecret" | "maintenance" | "realhost";
/** Room timers on the test Workers run this many times faster (TEST_TIME_SCALE). */
export const TIME_SCALE = 5;
export const WORKERS_DIR = "e2e/.workers";

const worker = (name: WorkerName, i: number) => ({
  name,
  // Fresh state from global setup; output to a log the teardown scans (and CI uploads on failure).
  command:
    `npx wrangler dev --port ${PORTS[name]} --inspector-port ${base + 100 + i} --persist-to ../../${WORKERS_DIR}/${name}/state ` +
    `--env-file ../../${WORKERS_DIR}/${name}/.env >> ../../${WORKERS_DIR}/${name}/worker.log 2>&1 ` +
    `|| { tail -n 40 ../../${WORKERS_DIR}/${name}/worker.log >&2; exit 1; }`,
  cwd: "apps/server",
  // Plain text: the teardown greps it.
  env: { NO_COLOR: "1", FORCE_COLOR: "0" },
  url: `http://localhost:${PORTS[name]}/api/health`,
  reuseExistingServer: false,
  timeout: 60_000,
  gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
});

export default defineConfig<TestOptions>({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  // The suites spend most of their time waiting on room timers and the Worker, not CPU.
  workers: process.env.CI ? 6 : undefined,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  use: {
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Video encoding for every page of every test costs CPU the runner needs: in CI, record it on the retry only.
    video: process.env.CI ? "on-first-retry" : "retain-on-failure",
    // Full Chromium, not the headless shell: the shell denies notifications whatever the context grants (invites-ui).
    // One browser for every test, so they all share workers and run in file order.
    ...(process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : { channel: "chromium" }),
  },
  projects: [
    {
      name: "analytics",
      testMatch: /\/(posthog|google)\.spec\.ts$/,
      // One at a time: both count every event the Worker sends to the PostHog stand-in. First in the list, so its
      // serial tests start right away instead of trailing the run.
      workers: 1,
      use: { baseURL: `http://localhost:${PORTS.analytics}`, ports: { google: PORTS.analyticsGoogle, posthog: PORTS.posthog } },
      webServer: worker("analytics", 1),
    },
    {
      name: "default",
      testIgnore: [/\/(posthog|google|nosecret|maintenance|realhost)\.spec\.ts$/],
      use: { baseURL: `http://localhost:${PORTS.default}`, ports: { google: PORTS.google, push: PORTS.push, deadPush: PORTS.deadPush } },
      webServer: worker("default", 0),
    },
    {
      name: "nosecret",
      testMatch: /\/nosecret\.spec\.ts$/,
      use: { baseURL: `http://localhost:${PORTS.nosecret}`, ports: { posthog: PORTS.noKeyPosthog } },
      webServer: worker("nosecret", 2),
    },
    {
      name: "maintenance",
      testMatch: /\/maintenance\.spec\.ts$/,
      use: { baseURL: `http://localhost:${PORTS.maintenance}` },
      webServer: worker("maintenance", 3),
    },
    {
      name: "realhost",
      testMatch: /\/realhost\.spec\.ts$/,
      use: { baseURL: `http://localhost:${PORTS.realhost}` },
      webServer: worker("realhost", 4),
    },
  ],
});
