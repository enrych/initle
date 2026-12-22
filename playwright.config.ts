// End-to-end tests: Playwright Test against local Workers (wrangler dev), one per configuration, each project's
// specs in e2e/<worker>/.
//
//   pnpm e2e                    every suite
//   pnpm e2e party friends      files matching these names
//   pnpm e2e -g "capped"        tests matching a title
//   pnpm e2e --project=nosecret one Worker configuration (only its Worker starts)
//
// Global setup (e2e/support/global-setup.ts) builds the web app once (E2E_SKIP_BUILD=1 reuses apps/web/dist), and gives
// each Worker a fresh local D1 and its settings. Each project's webServer then starts its Worker; its log is
// e2e/.workers/<name>/worker.log. Any 5xx in a Worker's log fails the run (global teardown), unless 503s are that
// Worker's point. Env: E2E_PORT_BASE (default 8800; every port derives from it), SHOTS=1 (attach review screenshots
// to the report), SHOTS_DIR=<dir> (save them there too). The push opt-in test needs Google Chrome installed.
import { defineConfig } from "@playwright/test";
import type { TestOptions } from "./e2e/support/fixtures";
import { INSPECTOR_PORT_BASE, STUB_PORTS, WORKER_NAMES, WORKER_PORTS, workerDir, workerUrl, type WorkerName } from "./e2e/support/workers";

// The browsers and the tests' own API calls share one time zone. Calls made without a page send no zone and get
// UTC's date, so the browsers are on UTC too.
process.env.TZ = "UTC";

const isCI = !!process.env.CI;

function workerServer(name: WorkerName) {
  const dir = `../../${workerDir(name)}`;
  return {
    name,
    // Fresh state from global setup; output to a log the teardown scans (and CI uploads on failure).
    command:
      `pnpm exec wrangler dev --port ${WORKER_PORTS[name]} --inspector-port ${INSPECTOR_PORT_BASE + WORKER_NAMES.indexOf(name)} ` +
      `--persist-to ${dir}/state --env-file ${dir}/.env >> ${dir}/worker.log 2>&1 || { tail -n 40 ${dir}/worker.log >&2; exit 1; }`,
    cwd: "apps/server",
    // Plain text: the teardown greps it.
    env: { NO_COLOR: "1", FORCE_COLOR: "0" },
    url: `${workerUrl(name)}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
  };
}

export default defineConfig<TestOptions>({
  testDir: "e2e",
  globalSetup: "./e2e/support/global-setup.ts",
  fullyParallel: true,
  // The suites spend most of their time waiting on room timers and the Worker, not CPU.
  workers: isCI ? 6 : undefined,
  // No retries: a test that fails once fails the run, so a flake is seen and fixed, never passed on a second try.
  retries: 0,
  forbidOnly: isCI,
  timeout: 120_000,
  // The Worker answers within a second; a loaded CI runner and the sped-up room timers can take longer.
  expect: { timeout: 15_000 },
  reporter: isCI ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  use: {
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // No video: encoding every page costs CPU the Workers need, and a failure's trace has its screencast.
    video: "off",
    // Full Chromium, not the headless shell: the shell denies notifications whatever the context grants.
    channel: "chromium",
  },
  projects: [
    {
      // First in the list, so its one-at-a-time tests start right away instead of trailing the run.
      name: "analytics",
      testDir: "e2e/analytics",
      // One at a time: every test counts the events the Worker sends to the PostHog stand-in.
      workers: 1,
      use: { baseURL: workerUrl("analytics"), stubPorts: { google: STUB_PORTS.analyticsGoogle, posthog: STUB_PORTS.posthog } },
      webServer: workerServer("analytics"),
    },
    {
      name: "default",
      testDir: "e2e/default",
      use: { baseURL: workerUrl("default"), stubPorts: { google: STUB_PORTS.google, push: STUB_PORTS.push, deadPush: STUB_PORTS.deadPush } },
      webServer: workerServer("default"),
    },
    {
      name: "nosecret",
      testDir: "e2e/nosecret",
      use: { baseURL: workerUrl("nosecret"), stubPorts: { posthog: STUB_PORTS.noKeyPosthog } },
      webServer: workerServer("nosecret"),
    },
    {
      name: "maintenance",
      testDir: "e2e/maintenance",
      use: { baseURL: workerUrl("maintenance") },
      webServer: workerServer("maintenance"),
    },
    {
      name: "novapid",
      testDir: "e2e/novapid",
      use: { baseURL: workerUrl("novapid") },
      webServer: workerServer("novapid"),
    },
  ],
});
