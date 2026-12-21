// Hashing and MACs on WebCrypto (Worker, browser, Node). Server-side only in practice: not exported to the browser
// entry (client.ts).
import { toHex, utf8 } from "./bytes";
import { setBounded } from "./collections";

/** SHA-256 of `text` (UTF-8), as lowercase hex. */
export async function sha256Hex(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text))));
}

/** Imported HMAC-SHA-256 keys by secret: importing is the slow part, and an isolate uses one or two secrets. */
const HMAC_KEYS_MAX = 8;
const hmacKeys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  const cached = hmacKeys.get(secret);
  if (cached) return cached;
  const key = crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  setBounded(hmacKeys, secret, key, HMAC_KEYS_MAX);
  // A failed import is not cached: the next call tries again.
  key.catch(() => hmacKeys.delete(secret));
  return key;
}

/** HMAC-SHA-256 of `data` under `secret` (32 bytes). */
export async function hmacSign(secret: string, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), data));
}

/** Whether `mac` is the HMAC-SHA-256 of `data` under `secret` (compared in constant time by WebCrypto). */
export async function hmacVerify(secret: string, mac: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<boolean> {
  return crypto.subtle.verify("HMAC", await hmacKey(secret), mac, data);
}

/** Equal strings, in time that doesn't depend on where they differ (only on the length). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
