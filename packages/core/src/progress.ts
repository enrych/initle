// Signed progress for the stateless Daily and Solo: the server hands the browser a token holding the stage
// and the words found so far, HMAC-signed with a Worker secret, and only trusts progress that comes back in one.
// A missing, forged or foreign token means a fresh start (stage 0, nothing found): never more than was earned.
import { CONFIG } from "./config";
import { b64url, fromB64url } from "./webpush";

export type Progress = { stage: number; locked: number[] };
export const freshProgress = (): Progress => ({ stage: 0, locked: [] });

const enc = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();
const hmacKey = (secret: string) => {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
    key.catch(() => keys.delete(secret)); // don't cache a failure
  }
  return key;
};

/**
 * What the MAC covers: the body alone (progress tokens, unchanged so tokens in flight keep working), or, for any
 * other use, `<purpose>\0<body>`, so one kind of signed value can never pass as another.
 */
const macInput = (body: Uint8Array, purpose?: string) => new Uint8Array(purpose === undefined ? body : [...enc.encode(`${purpose}\0`), ...body]);

/** `data` as JSON, HMAC-signed with `secret` (for `purpose`, see macInput): `<body>.<mac>`, both base64url. */
export async function signJson(secret: string, data: unknown, purpose?: string): Promise<string> {
  const body = enc.encode(JSON.stringify(data));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), macInput(body, purpose)));
  return `${b64url(body)}.${b64url(mac)}`;
}

/** What signJson signed into `token` with `secret` for `purpose`, or undefined if it's missing, malformed, forged or for another purpose. */
export async function readSignedJson(secret: string | undefined, token: unknown, purpose?: string): Promise<unknown> {
  if (!secret || typeof token !== "string") return undefined;
  try {
    const [body, mac, extra] = token.split(".");
    if (!body || !mac || extra !== undefined) return undefined;
    const bytes = fromB64url(body);
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(mac), macInput(bytes, purpose)))) return undefined;
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

/**
 * The opaque tag an account's progress tokens carry as their owner (#82 §4.3): 12 bytes of an HMAC of its private
 * account id, so a token names its account without showing who (the friend code it carried before M2 is public).
 */
export async function ownerTag(secret: string, accountId: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`owner\0${accountId}`));
  return b64url(new Uint8Array(mac).slice(0, 12));
}

/** `puzzle` names what the progress is for ("daily:123", "solo:idioms-7"), so a token can't move to another puzzle. */
export const signProgress = (secret: string, puzzle: string, p: Progress): Promise<string> => signJson(secret, { v: 1, p: puzzle, s: p.stage, l: p.locked });

/** The progress in `token` if it's genuine and for `puzzle`; otherwise a fresh start. No secret: always fresh. */
export async function readProgress(secret: string | undefined, puzzle: string, token: unknown, words: number): Promise<Progress> {
  const d = (await readSignedJson(secret, token)) as { v?: unknown; p?: unknown; s?: unknown; l?: unknown } | null | undefined;
  if (!d || typeof d !== "object") return freshProgress();
  const stage = d.s;
  if (d.v !== 1 || d.p !== puzzle || !Number.isInteger(stage) || (stage as number) < 0 || (stage as number) > CONFIG.STAGES - 1) return freshProgress();
  if (!Array.isArray(d.l) || !d.l.every((i) => Number.isInteger(i) && i >= 0 && i < words)) return freshProgress();
  return { stage: stage as number, locked: [...new Set(d.l as number[])] };
}
