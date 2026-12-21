// Web Push sending crypto: RFC 8291 `aes128gcm` payload encryption and RFC 8292 VAPID.
// WebCrypto only, so it runs in the Worker and in vitest alike.
import { b64url, concat, fromB64url, utf8 } from "./bytes";

const subtle = () => crypto.subtle;

async function hkdf(salt: BufferSource, ikm: BufferSource, info: BufferSource, bytes: number) {
  const key = await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

const RECORD_SIZE = 4096;

/** Push services refuse VAPID tokens valid for over 24 h; 12 h leaves room for clock skew. */
const VAPID_TOKEN_LIFETIME_S = 12 * 3600;

/** Encrypts one push message for a subscription. `fixed` pins salt and sender keys for the RFC test vector only. */
export async function encryptPushPayload(
  plaintext: Uint8Array,
  sub: { p256dh: string; auth: string },
  fixed?: { salt: Uint8Array; serverKeys: CryptoKeyPair },
): Promise<Uint8Array> {
  const uaPublic = fromB64url(sub.p256dh);
  const salt = new Uint8Array(16);
  if (fixed) salt.set(fixed.salt);
  else crypto.getRandomValues(salt);
  const ecdh = { name: "ECDH", namedCurve: "P-256" } as const;
  const server = fixed?.serverKeys ?? ((await subtle().generateKey(ecdh, true, ["deriveBits"])) as CryptoKeyPair);
  // Cast: Workers types widen exportKey to ArrayBuffer | JsonWebKey; "raw" is always bytes.
  const asPublic = new Uint8Array((await subtle().exportKey("raw", server.publicKey)) as ArrayBuffer);

  const uaKey = await subtle().importKey("raw", uaPublic, ecdh, false, []);
  // Not an inline literal: Workers types name this field `$public`, the runtime (and DOM types) want `public`.
  const derive = { name: "ECDH", public: uaKey };
  const secret = new Uint8Array(await subtle().deriveBits(derive, server.privateKey, 256));

  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(fromB64url(sub.auth), secret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // Single record: plaintext + 0x02 (last-record delimiter), no extra padding.
  const aes = await subtle().importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));

  // Header: salt(16) | rs(4, big-endian) | idlen(1) | keyid(as_public).
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

/** VAPID `Authorization` header for one push endpoint. `now` is epoch ms. */
export async function vapidHeaders(
  endpoint: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  now: number,
): Promise<{ Authorization: string }> {
  const pub = fromB64url(vapid.publicKey);
  const jwk = { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)) };
  const key = await subtle().importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

  const json = (o: object) => b64url(utf8(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + VAPID_TOKEN_LIFETIME_S, sub: vapid.subject };
  const unsigned = `${json({ typ: "JWT", alg: "ES256" })}.${json(claims)}`;
  // WebCrypto ECDSA already returns raw r||s, which is exactly JWS ES256.
  const sig = new Uint8Array(await subtle().sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned)));
  return { Authorization: `vapid t=${unsigned}.${b64url(sig)}, k=${vapid.publicKey}` };
}
