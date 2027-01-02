// Randomness from WebCrypto: unpredictable, for tokens, ids and codes. `pick` and `pickDifferent` take any source.
import { toHex } from "./bytes";

/** One element of a non-empty `list`, drawn from `random` (Math.random by default: not for secrets). */
export const pick = <T,>(list: readonly T[], random: () => number = Math.random): T => list[Math.floor(random() * list.length)]!;

/**
 * `count` different elements of `list`, at most all of it, in the order drawn from `random`: each equally likely at
 * each place (the first `count` steps of a Fisher–Yates shuffle, on a copy).
 */
export function pickDifferent<T>(list: readonly T[], count: number, random: () => number): T[] {
  const left = [...list];
  const picked: T[] = [];
  while (picked.length < count && left.length > 0) {
    const at = Math.floor(random() * left.length);
    picked.push(left[at]!);
    left[at] = left.at(-1)!;
    left.pop();
  }
  return picked;
}

/** `n` cryptographically random bytes. */
export const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** `bytes` random bytes as lowercase hex (2 characters each): tokens, nonces, ids. */
export const randomHex = (bytes: number): string => toHex(randomBytes(bytes));

/**
 * `length` random characters of `alphabet`: one random byte each, taken modulo its size (uniform only for sizes that
 * divide 256, slightly biased otherwise).
 */
export const randomString = (alphabet: string, length: number): string => [...randomBytes(length)].map((b) => alphabet[b % alphabet.length]).join("");

/** A source of numbers in [0, 1): what a draw takes, so a test can give it a fixed one. */
export type RandomSource = () => number;

/** A cryptographically random number in [0, 1), 32 bits of it: for server-side draws. */
export const cryptoRandom: RandomSource = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
