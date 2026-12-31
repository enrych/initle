// Randomness from WebCrypto: unpredictable, for tokens, ids and codes. `pick` alone takes any source.
import { toHex } from "./bytes";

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

/** A source of numbers in [0, 1): what a draw takes, so a test can give it a fixed one. */
export type RandomSource = () => number;

/** A cryptographically random number in [0, 1), 32 bits of it: for server-side draws. */
export const cryptoRandom: RandomSource = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
