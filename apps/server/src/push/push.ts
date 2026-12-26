// Web Push: browser subscriptions and sending (RFC 8291 encryption + VAPID, from @initle/core).
import { encryptPushPayload, fromB64url, utf8, vapidHeaders, type PushMessage } from "@initle/core";
import { QueryBuilder, and, desc, eq, notInArray, players, pushSubscriptions, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { logFailure } from "../platform/log";
import type { SubscribeRequest } from "./requests";


/** Enough for a phone, a laptop and a few old browsers; older subscriptions go first. */
const MAX_SUBSCRIPTIONS = 10;

export type Subscription = { endpoint: string; p256dh: string; auth: string };

/** An uncompressed P-256 point and a 16-byte secret, or encryption would fail at send time. */
const P256DH_BYTES = 65;
const AUTH_BYTES = 16;
const MAX_ENDPOINT_LENGTH = 1024;
/** A push service answering one of these means the subscription is dead. */
const GONE_STATUSES = new Set([404, 410]);
/** A push service that hasn't answered by now won't: the send counts as failed, and the rest go on. */
const SEND_TIMEOUT_MS = 5_000;

/** The subscription a browser sent, or null when its push service or keys couldn't be sent to. */
export function toSubscription(env: Env, request: SubscribeRequest): Subscription | null {
  const { endpoint, keys } = request;
  const { p256dh, auth } = keys;
  if (!validEndpoint(env, endpoint)) return null;
  try {
    if (fromB64url(p256dh).length !== P256DH_BYTES || fromB64url(auth).length !== AUTH_BYTES) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

/** The browsers' push services. Anything else would let a player aim the Worker's POSTs at any host. */
const PUSH_HOST = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|.+\.push\.apple\.com|.+\.notify\.windows\.com)$/;

/**
 * A known push service over https. With PUSH_ALLOW_HTTP (tests only), also a plain-http fake on localhost:
 * the allowlist still applies to every other endpoint, so tests can check it.
 */
export function validEndpoint(env: Env, endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  try {
    const { protocol, hostname } = new URL(endpoint);
    if (protocol === "https:") return PUSH_HOST.test(hostname);
    return protocol === "http:" && !!env.PUSH_ALLOW_HTTP && (hostname === "localhost" || hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** Save this browser's subscription for `playerId`. Upserts by endpoint, so it follows whoever signed in last. */
export async function saveSubscription(db: D1Database, playerId: number, sub: Subscription) {
  const orm = database(db);
  const now = Date.now();
  const newest = new QueryBuilder()
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.player_id, playerId))
    .orderBy(desc(pushSubscriptions.updated_at))
    .limit(MAX_SUBSCRIPTIONS);
  await orm.batch([
    orm
      .insert(pushSubscriptions)
      .values({ endpoint: sub.endpoint, player_id: playerId, p256dh: sub.p256dh, auth: sub.auth, updated_at: now })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { player_id: sql`excluded.player_id`, p256dh: sql`excluded.p256dh`, auth: sql`excluded.auth`, updated_at: sql`excluded.updated_at` },
      }),
    orm.delete(pushSubscriptions).where(and(eq(pushSubscriptions.player_id, playerId), notInArray(pushSubscriptions.endpoint, newest))),
  ]);
}

/** Remove a subscription, only if it belongs to this player. */
export async function deleteSubscription(db: D1Database, playerId: number, endpoint: string) {
  await database(db)
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.player_id, playerId)));
}

/**
 * Send `msg` to every browser of the account `accountId` (players.account_id). Never throws: a push is a nudge, the app works without it.
 * A push service answering 404/410 means the subscription is dead, so it's deleted.
 */
export async function sendPush(env: Env, accountId: string, msg: PushMessage, ttlSec: number): Promise<void> {
  try {
    const subs = await database(env.DB)
      .select({ endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
      .from(pushSubscriptions)
      .innerJoin(players, eq(players.id, pushSubscriptions.player_id))
      .where(eq(players.account_id, accountId));
    await sendTo(env, subs, msg, ttlSec, "high");
  } catch (e) {
    logFailure("push: loading subscriptions failed", e);
  }
}

/** Send `msg` to these subscriptions. Never throws; dead subscriptions (404/410) are deleted. */
export async function sendTo(env: Env, subs: Subscription[], msg: PushMessage, ttlSec: number, urgency: "high" | "normal"): Promise<void> {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) {
    console.log("push: VAPID keys not set, skipping");
    return;
  }
  const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  const payload = utf8(JSON.stringify(msg));
  const drop = (endpoint: string) => database(env.DB).delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  await Promise.all(
    subs.map(async (sub) => {
      try {
        // Saved under an older rule (or a test setting): never sent to, and dropped.
        if (!validEndpoint(env, sub.endpoint)) return void (await drop(sub.endpoint));
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: {
            ...(await vapidHeaders(sub.endpoint, vapid, Date.now())),
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: String(Math.max(0, Math.floor(ttlSec))),
            urgency,
          },
          body: await encryptPushPayload(payload, sub),
          // A push service doesn't redirect: treat one as a failed send rather than POST somewhere else.
          redirect: "manual",
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        if (GONE_STATUSES.has(res.status)) {
          await drop(sub.endpoint);
        } else if (!res.ok) {
          console.error("push: service answered", res.status, new URL(sub.endpoint).host);
        }
      } catch (e) {
        logFailure("push: send failed", e);
      }
    }),
  );
}
