// The receiving end of Web Push, as a browser and its push service do it: a subscription's keys, the push service's
// VAPID check (RFC 8292) and the browser's decryption (RFC 8291, aes128gcm).
import { expect } from "@playwright/test";
import { randomBytes, webcrypto } from "node:crypto";
import type { PushHit } from "./stubs/push";

const { subtle } = webcrypto;
const encoder = new TextEncoder();
const base64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64url");
const fromBase64url = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));
/** The last record's delimiter (RFC 8188): padding, then this byte. */
const LAST_RECORD_DELIMITER = 2;

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string }; privateKey: CryptoKey; publicKey: Uint8Array; authSecret: Uint8Array };
export type PushPayload = { kind: string; room: string; inviteId: string; title: string; body: string };

/** A browser's subscription at `endpoint`: a P-256 key pair and a 16-byte auth secret. */
export async function newSubscription(endpoint: string): Promise<Subscription> {
  const pair = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const authSecret = randomBytes(16);
  return { endpoint, keys: { p256dh: base64url(publicKey), auth: base64url(authSecret) }, privateKey: pair.privateKey, publicKey, authSecret };
}

type PushHeaders = { pushService: string; vapidKey: string; ttl: number; urgency?: PushUrgency };
type PushUrgency = "high" | "normal";

/** Checks a push as the push service would (VAPID, headers; an invite's urgency unless `urgency` says otherwise), then
 * decrypts it as the browser would. */
export async function openPush(hit: PushHit, subscription: Subscription, { pushService, vapidKey, ttl, urgency = "high" }: PushHeaders) {
  await expectValidVapid(String(hit.headers.authorization ?? ""), pushService, vapidKey);
  expect(hit.headers["content-encoding"]).toBe("aes128gcm");
  expect(hit.headers.ttl).toBe(String(ttl));
  expect(hit.headers.urgency).toBe(urgency);
  return decrypt(subscription, hit.body);
}

async function expectValidVapid(authorization: string, pushService: string, vapidKey: string) {
  const parts = authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  expect(parts, `Authorization header: ${authorization}`).not.toBeNull();
  const [, header, payload, signature, key] = parts!;
  expect(key).toBe(vapidKey);
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  expect(claims).toMatchObject({ aud: pushService, sub: expect.any(String) });
  expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  const raw = fromBase64url(vapidKey);
  const jwk = { kty: "EC", crv: "P-256", x: base64url(raw.slice(1, 33)), y: base64url(raw.slice(33, 65)) };
  const verifier = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, fromBase64url(signature), encoder.encode(`${header}.${payload}`));
  expect(valid, "the VAPID JWT's signature").toBe(true);
}

async function decrypt(subscription: Subscription, body: Uint8Array): Promise<PushPayload> {
  const salt = body.slice(0, 16);
  const keyIdLength = body[20];
  const serverPublicKey = body.slice(21, 21 + keyIdLength);
  const ciphertext = body.slice(21 + keyIdLength);
  const serverKey = await subtle.importKey("raw", serverPublicKey, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sharedSecret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: serverKey }, subscription.privateKey, 256));
  const keyInfo = Buffer.concat([encoder.encode("WebPush: info\0"), subscription.publicKey, serverPublicKey]);
  const inputKey = await hkdf(subscription.authSecret, sharedSecret, keyInfo, 32);
  const contentKey = await hkdf(salt, inputKey, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, inputKey, encoder.encode("Content-Encoding: nonce\0"), 12);
  const aes = await subtle.importKey("raw", contentKey, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ciphertext));
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--;
  expect(plain[end], "the last record's delimiter").toBe(LAST_RECORD_DELIMITER);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end)));
}

async function hkdf(salt: Uint8Array, inputKey: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await subtle.importKey("raw", inputKey, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}
