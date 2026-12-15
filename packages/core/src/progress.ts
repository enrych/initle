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

/** `puzzle` names what the progress is for ("daily:123", "solo:idioms-7"), so a token can't move to another puzzle. */
export async function signProgress(secret: string, puzzle: string, p: Progress): Promise<string> {
  const body = enc.encode(JSON.stringify({ v: 1, p: puzzle, s: p.stage, l: p.locked }));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), body));
  return `${b64url(body)}.${b64url(mac)}`;
}

/** The progress in `token` if it's genuine and for `puzzle`; otherwise a fresh start. No secret: always fresh. */
export async function readProgress(secret: string | undefined, puzzle: string, token: unknown, words: number): Promise<Progress> {
  if (!secret || typeof token !== "string") return freshProgress();
  try {
    const [body, mac, extra] = token.split(".");
    if (!body || !mac || extra !== undefined) return freshProgress();
    const bytes = fromB64url(body);
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(mac), bytes))) return freshProgress();
    const d = JSON.parse(new TextDecoder().decode(bytes)) as { v?: unknown; p?: unknown; s?: unknown; l?: unknown };
    const stage = d.s;
    if (d.v !== 1 || d.p !== puzzle || !Number.isInteger(stage) || (stage as number) < 0 || (stage as number) > CONFIG.STAGES - 1) return freshProgress();
    if (!Array.isArray(d.l) || !d.l.every((i) => Number.isInteger(i) && i >= 0 && i < words)) return freshProgress();
    return { stage: stage as number, locked: [...new Set(d.l as number[])] };
  } catch {
    return freshProgress();
  }
}
