// Bytes and their text forms: UTF-8, hex and base64url. Web-standard APIs only (TextEncoder, btoa/atob), so it runs in
// the Worker, the browser and Node alike. Not Uint8Array's native toHex/toBase64/fromBase64: Node 22 (tests, tools) and
// browsers from before 2025 (iOS < 18.2) don't have them.

// Pure: a bundle that uses neither leaves them out.
const encoder = /* @__PURE__ */ new TextEncoder();
const decoder = /* @__PURE__ */ new TextDecoder();

/** `s` as UTF-8 bytes. (Cast: Workers types widen encode's buffer to ArrayBufferLike; it is always a fresh ArrayBuffer.) */
export const utf8 = (s: string): Uint8Array<ArrayBuffer> => encoder.encode(s) as Uint8Array<ArrayBuffer>;

/** UTF-8 bytes as a string (malformed sequences become U+FFFD). */
export const fromUtf8 = (bytes: Uint8Array): string => decoder.decode(bytes);

/** Lowercase hex, two digits per byte. */
export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Base64url without padding (RFC 4648 §5), as JWTs, VAPID and Web Push use it. */
export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Base64url (padded or not) back to bytes. Throws on anything that isn't base64. */
export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The parts one after another, in a new array. */
export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}
