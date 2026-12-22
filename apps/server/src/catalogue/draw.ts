// Random draws from the catalogue: by (pack, number), looked up in one trip per round.
import { type Puzzle, cryptoRandom, shuffle } from "@initle/core";
import { type Pack, getPacks, isPlayable, puzzlesAtNumbers } from "./puzzles";

/** Draw rounds before a room gets what was found so far. */
const MAX_ROUNDS = 8;
/** Extra numbers drawn per round, for those that are gaps, excluded or fail the checks: 25% more, plus 2. */
const OVERDRAW_FACTOR = 1.25;
const OVERDRAW_EXTRA = 2;

/** One of `list`, with chances by `weight`; null if every weight is 0. */
export function pickWeighted<T>(list: readonly T[], weight: (t: T) => number): T | null {
  const total = list.reduce((sum, t) => sum + weight(t), 0);
  if (total <= 0) return null;
  let at = cryptoRandom() * total;
  for (const t of list) if ((at -= weight(t)) < 0 && weight(t) > 0) return t;
  return list.findLast((t) => weight(t) > 0) ?? null;
}

/** A random number in 1..max. */
export const randomNumberUpTo = (max: number) => 1 + Math.floor(cryptoRandom() * max);

export type DrawOptions = { exclude?: ReadonlySet<string>; accept?: (item: Puzzle) => boolean };

/**
 * Up to `n` random puzzles of these packs, each at most once, leaving out `exclude`, any that fail the checks and any
 * `accept` refuses (a family game's filter, so it still gets `n`): random numbers drawn per pack (packs weighed by
 * numbers not yet tried), looked up by (pack, seq) in one trip per round. Null: a pack doesn't exist. With the pack
 * names, for the room.
 */
export async function randomPuzzles(
  db: D1Database,
  packIds: readonly string[],
  n: number,
  { exclude = new Set(), accept = () => true }: DrawOptions = {},
): Promise<{ names: Record<string, string>; items: Puzzle[] } | null> {
  const packs = await findPacks(db, packIds);
  if (!packs) return null;
  const tried = new Map(packs.map((p) => [p.id, new Set<number>()]));
  const found = new Map<string, Puzzle>();
  for (let round = 0; round < MAX_ROUNDS && found.size < n; round++) {
    const numbersByPack = drawNumbers(packs, tried, Math.ceil((n - found.size) * OVERDRAW_FACTOR) + OVERDRAW_EXTRA);
    if (numbersByPack.size === 0) break;
    for (const r of await puzzlesAtNumbers(db, numbersByPack)) if (!exclude.has(r.item.id) && accept(r.item) && isPlayable(r)) found.set(r.item.id, r.item);
  }
  return { names: Object.fromEntries(packs.map((p) => [p.id, p.name])), items: shuffle([...found.values()], cryptoRandom).slice(0, n) };
}

/** These packs (each once), or null if one doesn't exist. */
async function findPacks(db: D1Database, packIds: readonly string[]): Promise<Pack[] | null> {
  const all = await getPacks(db);
  const packs = [...new Set(packIds)].map((id) => all.find((p) => p.id === id));
  return packs.every((p) => p !== undefined) ? packs : null;
}

/** `count` numbers not tried yet, by pack (packs weighed by the numbers they have left); each is added to `tried`. */
function drawNumbers(packs: Pack[], tried: Map<string, Set<number>>, count: number): Map<string, number[]> {
  const numbersByPack = new Map<string, number[]>();
  const numbersLeft = (p: Pack) => p.maxSeq - tried.get(p.id)!.size;
  for (let k = count; k > 0; k--) {
    const pack = pickWeighted(packs, numbersLeft);
    if (!pack) break;
    numbersByPack.set(pack.id, [...(numbersByPack.get(pack.id) ?? []), drawUntriedNumber(pack.maxSeq, tried.get(pack.id)!)!]);
  }
  return numbersByPack;
}

/** A number in 1..max not in `tried` (which gets it), or null when all are. */
function drawUntriedNumber(max: number, tried: Set<number>): number | null {
  if (tried.size >= max) return null;
  let seq: number;
  if (tried.size * 2 < max) {
    do seq = randomNumberUpTo(max);
    while (tried.has(seq));
  } else {
    const left: number[] = [];
    for (let s = 1; s <= max; s++) if (!tried.has(s)) left.push(s);
    seq = left[Math.floor(cryptoRandom() * left.length)]!;
  }
  tried.add(seq);
  return seq;
}
