/** Room timers on the test Worker run this many times faster (TEST_TIME_SCALE; scripts/e2e.sh passes the same). */
export const TIME_SCALE = Number(process.env.E2E_TIME_SCALE) || 5;

// Every port an e2e run uses comes from one base (E2E_PORT_BASE, default 8787), so two runs on one machine
// don't collide. scripts/e2e.sh derives the same numbers for the Workers it starts.
const base = Number(process.env.E2E_PORT_BASE) || 8787;

export const PORTS = {
  /** The test Worker (scripts/e2e.sh). */
  worker: base,
  /** The second Worker, without PROGRESS_SECRET. */
  nosecret: base + 3,
  /** The third Worker, with MAINTENANCE=writes. */
  maintenance: base + 4,
  /** PostHog stand-in (POSTHOG_HOST). */
  posthog: base + 9,
  /** A push endpoint nobody listens on. */
  deadPush: base + 10,
  /** Push service stand-in (e2e/invites.mjs). */
  push: base + 11,
  /** Google stand-in (GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL). */
  google: base + 12,
};
