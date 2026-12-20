// A keyed shuffle of 0..n-1 that needs no stored order (#103): Solo walks a pack in a per-player order by position
// alone, so the next puzzle is one lookup however big the pack is.

/** One Feistel round's function: a 32-bit mix (murmur3's finalizer) of the half, the key and the round. */
function mix(half: number, key: number, round: number): number {
  let h = (half ^ Math.imul(key ^ Math.imul(round + 1, 0x9e3779b9), 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Where position `i` (0 ≤ i < n) lands in the shuffle of 0..n-1 keyed by `key` (32 bits): a bijection, so walking
 * i = 0, 1, … n-1 visits every number once. A 4-round balanced Feistel network over the smallest power of 4 ≥ n
 * (a permutation of that domain), cycle-walked back into 0..n-1 (fewer than 4 steps on average). n < 2^30.
 */
export function permute(i: number, n: number, key: number): number {
  if (!Number.isInteger(n) || n < 1 || n >= 2 ** 30) throw new RangeError(`permute: bad n ${n}`);
  if (!Number.isInteger(i) || i < 0 || i >= n) throw new RangeError(`permute: ${i} is outside 0..${n - 1}`);
  let half = 1;
  while (2 ** (2 * half) < n) half++;
  const mask = (1 << half) - 1;
  let x = i;
  do {
    let l = x >>> half;
    let r = x & mask;
    for (let round = 0; round < 4; round++) [l, r] = [r, (l ^ mix(r, key, round)) & mask];
    x = ((l << half) | r) >>> 0;
  } while (x >= n);
  return x;
}
