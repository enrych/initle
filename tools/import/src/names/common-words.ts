// Common English words, and what each ordinarily means. A common word is one of the 50,000 most frequent words of
// English film subtitles (OpenSubtitles 2018, counted by hermitdave/FrequencyWords, CC BY-SA 4.0) that is also in the
// ENABLE dictionary (public domain): subtitles are full of names ("jonas" is the 6,313th word, "yonkers" the
// 27,818th) and a dictionary has none. What a word ordinarily means is English Wikipedia's article of exactly that
// title, reached directly or by a redirect of that title ("Friend" redirects to "Friendship"), its singular or
// plural standing in when the word's own form has none; never a broader article found another way.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { matchKey } from "@initle/core";
import { type Download, downloadAll, type Host } from "./download";

// Each list is pinned by commit and checked by SHA-256, so every import reads the same words. Fetched, not committed:
// files the repo doesn't need, and the checksum makes them as fixed as committed ones.
const GITHUB_RAW: Host = { base: "https://raw.githubusercontent.com", connections: 1 };
type WordList = { path: string; file: string; sha256: string };
const ENABLE: WordList = {
  path: "dolph/dictionary/694bf9529e986f9175dcbf5fe5875d111941b708/enable1.txt",
  file: "enable1.txt",
  sha256: "3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89",
};
const FREQUENT: WordList = {
  path: "hermitdave/FrequencyWords/525f9b560de45753a5ea01069454e72e9aa541c6/content/2018/en/en_50k.txt",
  file: "en_50k.txt",
  sha256: "5351ff405b1126ef555791dd4d9798a48e3e9a501a9fc481a9da957752cfb458",
};
const WORD_LISTS = [ENABLE, FREQUENT];

/** A common word as the frequency list writes it ("don't"), and its line there (1 is the most frequent). */
export type CommonWord = { word: string; rank: number };

/**
 * A word's ordinary meaning: the views of its pages (the most viewed of its title's page, a redirect's target, and that
 * article with its redirects), the Wikidata item of its article (null for a disambiguation page), and whether that
 * item is itself a name (Paris, of "paris").
 */
export type WordMeaning = { item: number | null; views: number; isName: boolean };

/** The common words' ranks and the ordinary meaning of each that has a page, by match key. */
export type OrdinaryWords = { common: ReadonlyMap<string, number>; meanings: ReadonlyMap<string, WordMeaning> };

export async function fetchWordLists(dir: string): Promise<void> {
  const downloads: Download[] = WORD_LISTS.map((list) => ({ path: list.path, file: join(dir, list.file) }));
  await downloadAll(downloads, [GITHUB_RAW], () => {});
  for (const list of WORD_LISTS) {
    const sha = createHash("sha256").update(await readFile(join(dir, list.file))).digest("hex");
    if (sha !== list.sha256) throw new Error(`${join(dir, list.file)} isn't the pinned word list (SHA-256 ${sha}).`);
  }
}

/** The common words, each once, by match key ("dont"). */
export async function readCommonWords(dir: string): Promise<Map<string, CommonWord>> {
  const dictionary = new Set((await readFile(join(dir, ENABLE.file), "utf8")).split("\n").map(matchKey));
  const common = new Map<string, CommonWord>();
  const lines = (await readFile(join(dir, FREQUENT.file), "utf8")).split("\n");
  lines.forEach((line, i) => {
    const word = line.split(" ")[0]!;
    const key = matchKey(word);
    if (key && dictionary.has(key) && !common.has(key)) common.set(key, { word, rank: i + 1 });
  });
  return common;
}

/** The titles that may be a word's article, best first: the word itself, then its singular or plural. */
export function titlesOf(word: string): string[] {
  const otherForm = word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : `${word}s`;
  return [word, otherForm].map((form) => form.charAt(0).toUpperCase() + form.slice(1));
}
