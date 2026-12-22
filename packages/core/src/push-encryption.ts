// RFC 8291 `aes128gcm` encryption of one Web Push message, for a given salt and sender key pair. Not exported from
// the package: webpush.ts calls it with fresh ones, and the tests with the RFC's test vector.
import { concat, fromB64url, utf8 } from "./bytes";

export type PushSubscriptionKeys = { p256dh: string; auth: string };

const RECORD_SIZE = 4096;
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

export async function encryptForSubscription(
  plaintext: Uint8Array,
  sub: PushSubscriptionKeys,
  salt: Uint8Array<ArrayBuffer>,
  serverKeys: CryptoKeyPair,
): Promise<Uint8Array> {
  const uaPublic = fromB64url(sub.p256dh);
  // Cast: Workers types widen exportKey to ArrayBuffer | JsonWebKey; "raw" is always bytes.
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", serverKeys.publicKey)) as ArrayBuffer);
  const secret = await sharedSecret(uaPublic, serverKeys.privateKey);

  const keyInfo = concat(utf8("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(fromB64url(sub.auth), secret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // Single record: plaintext + 0x02 (last-record delimiter), no extra padding.
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));

  // Header: salt(16) | rs(4, big-endian) | idlen(1) | keyid(as_public).
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

async function sharedSecret(uaPublic: Uint8Array<ArrayBuffer>, serverPrivate: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, ECDH, false, []);
  // Not an inline literal: Workers types name this field `$public`, the runtime (and DOM types) want `public`.
  const derive = { name: "ECDH", public: uaKey };
  return new Uint8Array(await crypto.subtle.deriveBits(derive, serverPrivate, 256));
}

async function hkdf(salt: BufferSource, ikm: BufferSource, info: BufferSource, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}
