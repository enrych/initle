// Settings that aren't in wrangler.jsonc (set with `wrangler secret put`, or `.dev.vars` locally).
interface Env {
  /** Google sign-in is off unless both of these are set. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Tests only: stand-ins for Google's endpoints. */
  GOOGLE_AUTH_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  /** Tests only: divides every game timer (a room's round and its reveal, a Solo game), e.g. "5". Never set in production. */
  TEST_TIME_SCALE?: string;
  /** Tests only: the instant every date is computed from (src/platform/calendar.ts), e.g. "2026-12-15T12:00:00.000Z". Never set in production. */
  TEST_NOW?: string;
  /** Web Push signing key (secret, pairs with VAPID_PUBLIC_KEY in wrangler.jsonc). Unset: no pushes are sent. */
  VAPID_PRIVATE_KEY?: string;
  /** HMAC key that signs a sign-in's cookies and a Solo game (secret, required in production). Unset: Google sign-in and Solo answer 503. */
  PROGRESS_SECRET?: string;
  /**
   * HMAC key that signs every player's token (secret, required). Unset: no request can be told who it is (503).
   * Changing it signs everyone out: each device starts again as a new guest.
   */
  PLAYER_TOKEN_SECRET?: string;
  /** Where feedback is emailed (secret): a verified destination address in Cloudflare Email Service. Unset: feedback answers 502, as a failed send. */
  FEEDBACK_TO?: string;
  /** PostHog project API key (secret). Unset: no analytics are sent. POSTHOG_HOST (wrangler.jsonc) picks the region. */
  POSTHOG_KEY?: string;
  /**
   * The maintenance switch (platform/maintenance.ts): "writes" pauses every database write; unset or "" = off. A plain
   * dashboard variable, not in wrangler.jsonc, so deploys keep it (keep_vars). Tests set it with --var.
   */
  MAINTENANCE?: string;
  /** Tests only: allow http: push endpoints (a local fake push service). Never set in production. */
  PUSH_ALLOW_HTTP?: string;
}

// Font files bundled with the Worker (wrangler.jsonc rules): their bytes.
declare module "*.ttf" {
  const bytes: ArrayBuffer;
  export default bytes;
}
