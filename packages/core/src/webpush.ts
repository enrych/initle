// Web Push sending crypto: RFC 8291 `aes128gcm` payload encryption and RFC 8292 VAPID.
// WebCrypto only, so it runs in the Worker and in vitest alike.
import { b64url, fromB64url, utf8 } from "./bytes";
import { type PushSubscriptionKeys, encryptForSubscription } from "./push-encryption";

/** Push services refuse VAPID tokens valid for over 24 h; 12 h leaves room for clock skew. */
const VAPID_TOKEN_LIFETIME_S = 12 * 3600;

/** Encrypts one push message for a subscription, with a fresh salt and sender key each time. */
export async function encryptPushPayload(plaintext: Uint8Array, sub: PushSubscriptionKeys): Promise<Uint8Array> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const serverKeys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return encryptForSubscription(plaintext, sub, salt, serverKeys);
}

/** VAPID `Authorization` header for one push endpoint. `now` is epoch ms. */
export async function vapidHeaders(
  endpoint: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  now: number,
): Promise<{ Authorization: string }> {
  const pub = fromB64url(vapid.publicKey);
  const jwk = { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)) };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

  const json = (o: object) => b64url(utf8(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + VAPID_TOKEN_LIFETIME_S, sub: vapid.subject };
  const unsigned = `${json({ typ: "JWT", alg: "ES256" })}.${json(claims)}`;
  // WebCrypto ECDSA already returns raw r||s, which is exactly JWS ES256.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned)));
  return { Authorization: `vapid t=${unsigned}.${b64url(sig)}, k=${vapid.publicKey}` };
}
