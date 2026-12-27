// A one-word spelling that is also an ordinary English word ("dog", "grain") counts only when the thing it names is
// better known than the word's ordinary meaning: the film Dog doesn't make "dog" a name, Apple Inc. does make "apple"
// one. When the word names a Wikidata kind (dog, the animal: its article's title, or a redirect to it), the name must
// have more views than that article; when it's only in the ENABLE word list (public domain, the word-game standard), the name must be
// well known. Spellings of more than one word are never blocked.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { matchKey } from "@initle/core";
import { type Download, downloadAll } from "./download";
import { displayNameOf, type IndexedName } from "./indexed-name";

// Pinned by commit and checked by SHA-256, so every import reads the same list (172,823 words). Fetched, not
// committed: 1.7 MB the repo doesn't need, and the checksum makes it as fixed as a committed file.
const ENABLE_HOST = { base: "https://raw.githubusercontent.com/dolph/dictionary", connections: 1 };
const ENABLE_PATH = "694bf9529e986f9175dcbf5fe5875d111941b708/enable1.txt";
const ENABLE_SHA256 = "3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89";
const ENABLE_FILE = "enable1.txt";

/** Ordinary English words, as match keys: the dictionary's, and the kinds' with the fame of their meaning. */
export type OrdinaryWords = { dictionary: ReadonlySet<string>; kindFame: ReadonlyMap<string, number> };

/** What the rule did to a name: the name with the spellings it kept (null when none is left), and its ordinary words. */
export type CommonWordVerdict = { kept: IndexedName | null; blocked: string[]; keptForFame: string[] };

export async function fetchWordList(dir: string): Promise<void> {
  const download: Download = { path: ENABLE_PATH, file: join(dir, ENABLE_FILE) };
  await downloadAll([download], [ENABLE_HOST], () => {});
  const sha = createHash("sha256").update(await readFile(download.file)).digest("hex");
  if (sha !== ENABLE_SHA256) throw new Error(`${download.file} isn't the pinned word list (SHA-256 ${sha}).`);
}

export async function readDictionary(dir: string): Promise<Set<string>> {
  return new Set((await readFile(join(dir, ENABLE_FILE), "utf8")).split("\n").map(matchKey).filter(Boolean));
}

/** A kind of thing: its article's title, the titles that redirect to it, and its fame. */
export type Kind = { title: string; redirects: readonly string[]; fame: number };

/**
 * The fame of each word's ordinary meaning: the best known kind named by it. A kind is named by its title, and by a
 * redirect that is a dictionary word ("Sunflower" redirects to "Common sunflower"); other redirects to it are too
 * loose ("Pooch") to make a word ordinary.
 */
export function kindFameOf(kinds: Iterable<Kind>, dictionary: ReadonlySet<string>): Map<string, number> {
  const fame = new Map<string, number>();
  for (const kind of kinds) {
    const redirectWords = kind.redirects.map(wordOf).filter((word) => dictionary.has(word));
    for (const word of [wordOf(kind.title), ...redirectWords]) if (word) fame.set(word, Math.max(fame.get(word) ?? 0, kind.fame));
  }
  return fame;
}

const wordOf = (title: string) => matchKey(displayNameOf(title, null));

export function applyCommonWordRule(name: IndexedName, words: OrdinaryWords, wellKnownFame: number): CommonWordVerdict {
  const blocked: string[] = [];
  const keptForFame: string[] = [];
  const spellings = name.spellings.filter((spelling) => {
    if (spelling.initials.length !== 1 || !isOrdinaryWord(spelling.matchKey, words)) return true;
    const beatsTheWord = beats(name.fame, spelling.matchKey, words, wellKnownFame);
    (beatsTheWord ? keptForFame : blocked).push(spelling.matchKey);
    return beatsTheWord;
  });
  return { kept: spellings.length ? { ...name, spellings } : null, blocked, keptForFame };
}

const isOrdinaryWord = (word: string, words: OrdinaryWords) => words.kindFame.has(word) || words.dictionary.has(word);

/** Is a name of this fame better known than the word's ordinary meaning? */
function beats(fame: number, word: string, words: OrdinaryWords, wellKnownFame: number): boolean {
  const kindFame = words.kindFame.get(word);
  return kindFame === undefined ? fame >= wellKnownFame : fame > kindFame;
}
