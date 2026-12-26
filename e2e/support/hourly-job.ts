// The Worker's hourly job (its scheduled handler), run on demand: nothing runs on a schedule under wrangler dev.
import { expect } from "@playwright/test";
import { TEST_NOW } from "./workers";

/** wrangler dev's local endpoint that runs the Worker's scheduled handler as of a given time (ms). */
const SCHEDULED_PATH = "/cdn-cgi/local/scheduled";

/**
 * Run the hourly job on the Worker at `baseURL`, as of `at`. By default the Workers' pinned instant (noon UTC), when
 * it is evening in none of the suites' players' time zones: no streak reminder goes out with it.
 */
export async function runHourlyJob(baseURL: string, at = Date.parse(TEST_NOW)): Promise<void> {
  const run = await fetch(`${baseURL}${SCHEDULED_PATH}?time=${at}`);
  expect(run.status, await run.text()).toBe(200);
}
