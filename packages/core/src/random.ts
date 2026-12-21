// Randomness. Seeded (mulberry32, shuffle with a given source): reproducible, for the reducer and race order.
// Crypto (randomBytes and the rest): unpredictable, for tokens, ids, codes and server-side draws.
import { toHex } from "./bytes";

/** Small seeded PRNG (mulberry32). Deterministic so reducer output is reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A shuffled copy of `arr` (Fisher-Yates), drawing from `random` (a number in [0, 1)). */
export function shuffle<T>(arr: readonly T[], random: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** One element of a non-empty `list`, drawn from `random` (Math.random by default: not for secrets). */
export const pick = <T,>(list: readonly T[], random: () => number = Math.random): T => list[Math.floor(random() * list.length)]!;

/** `n` cryptographically random bytes. */
export const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** `bytes` random bytes as lowercase hex (2 characters each): tokens, nonces, ids. */
export const randomHex = (bytes: number): string => toHex(randomBytes(bytes));

/**
 * `length` random characters of `alphabet`: one random byte each, taken modulo its size (uniform only for sizes that
 * divide 256, slightly biased otherwise).
 */
export const randomString = (alphabet: string, length: number): string => [...randomBytes(length)].map((b) => alphabet[b % alphabet.length]).join("");

/** A cryptographically random 32-bit unsigned integer. */
export const randomUint32 = (): number => crypto.getRandomValues(new Uint32Array(1))[0]!;

/** A cryptographically random number in [0, 1) (32 bits of it). */
export const cryptoRandom = (): number => randomUint32() / 2 ** 32;
