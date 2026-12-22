// The Worker's calendar: the instant every date is computed from (today's Daily, streaks, boards).
import { env } from "cloudflare:workers";

// The module's env is typed by the generated Cloudflare.Env, which leaves out the settings env.d.ts declares.
const settings = env as Env;

/**
 * Now, for dates. TEST_NOW (an ISO instant) pins it on the test Workers, so a run that crosses midnight plays one
 * Daily throughout; it exists only in their settings, never in wrangler.jsonc or production (test/calendar.test.ts).
 */
export const calendarNow = (): number => (settings.TEST_NOW ? Date.parse(settings.TEST_NOW) : Date.now());
