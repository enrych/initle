import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchKey } from "@initle/core";
import { describe, expect, it } from "vitest";
import { type OrdinaryWords, readCommonWords, titlesOf } from "../src/names/common-words";
import { DENIED_SPELLINGS } from "../src/names/denied-spellings";
import { OTHER_KIND } from "../src/names/name-kinds";
import { indexName, type NameSource, type SpellingRules } from "../src/names/indexed-name";

// The two lists as they are written: the frequency list ("word count", most frequent first) has names; ENABLE has
// almost none ("yonkers" is in it, as the plural of "yonker", a youngster).
const FREQUENT_LINES = ["you 28787591", "friends 1", "dog 1", "sun 1", "jonas 1", "apple 1", "titanic 1", "avatar 1", "homeland 1", "grain 1", "tango 1", "yonkers 1", "sunflower 1", "samara 1", "brunswick 1", "punter 1", "presentations 1", "girlfriend 1", "er 1"];
const ENABLE_WORDS = ["you", "yonkers", "friends", "dog", "sun", "apple", "titanic", "avatar", "homeland", "grain", "tango", "sunflower", "samara", "punter", "presentations", "girlfriend", "er"];

// Each word's own article: its Wikidata item and fame. The kinds' fames are made up, the names' are the December 2026
// build's; "sunflower" is the article "Common sunflower" by the redirect "Sunflower", "yonkers" the city by "Yonkers".
const MEANINGS: [string, number, number][] = [
  ["friends", 79784, 1_716_318],
  ["sun", 525, 2_402_094],
  ["samara", 894, 182_442],
  ["yonkers", 128114, 400_000],
  ["titanic", 25173, 2_460_636],
  ["homeland", 642555, 150_000],
  ["dog", 144, 1_400_000],
  ["grain", 2995529, 60_000],
  ["sunflower", 171497, 250_000],
  ["tango", 338450, 300_000],
  ["apple", 89, 900_000],
  ["avatar", 83090, 400_000],
];

async function commonWords(): Promise<Set<string>> {
  const dir = await mkdtemp(join(tmpdir(), "names-words-"));
  await writeFile(join(dir, "en_50k.txt"), FREQUENT_LINES.join("\n"));
  await writeFile(join(dir, "enable1.txt"), ENABLE_WORDS.join("\n"));
  return new Set((await readCommonWords(dir)).keys());
}

async function rules(): Promise<SpellingRules> {
  const words: OrdinaryWords = { common: await commonWords(), meanings: new Map(MEANINGS.map(([word, item, fame]) => [word, { item, fame }])) };
  const denied = new Map(DENIED_SPELLINGS.map((d) => [d.wikidataId, new Set([matchKey(d.spelling)])]));
  return { words, denied };
}

const source = (wikidataId: number, title: string, fame: number, aliases: string[] = [], mainRedirect: string | null = null): NameSource => ({
  wikidataId,
  title,
  details: { description: null, kind: OTHER_KIND, year: null, country: null },
  label: null,
  aliases,
  mainRedirect,
  fame,
});

async function indexed(name: NameSource) {
  return indexName(name, await rules())!;
}

const keysOf = async (name: NameSource) => (await indexed(name)).kept?.spellings.map((s) => s.matchKey) ?? [];

describe("common words", () => {
  it("are frequent words that are in the dictionary, which leaves out the names subtitles are full of", async () => {
    const common = await commonWords();
    for (const word of ["friends", "punter", "presentations", "girlfriend"]) expect(common.has(word), word).toBe(true);
    for (const name of ["jonas", "brunswick"]) expect(common.has(name), name).toBe(false);
  });

  it("are looked up by their own title, then their singular or plural", () => {
    expect(titlesOf("friends")).toEqual(["Friends", "Friend"]);
    expect(titlesOf("dog")).toEqual(["Dog", "Dogs"]);
  });
});

describe("the common-word rule: a name must beat its word's own article", () => {
  it("keeps a word whose article is the name itself, or that isn't a common word", async () => {
    expect(await keysOf(source(79784, "Friends", 1_716_318))).toEqual(["friends"]);
    expect(await keysOf(source(525, "Sun", 2_402_094))).toEqual(["sun"]);
    expect(await keysOf(source(894, "Samara", 182_442))).toEqual(["samara"]);
    expect(await keysOf(source(128114, "Yonkers, New York", 400_000, ["Yonkers"]))).toContain("yonkers");
    expect(await keysOf(source(326029, "Duchy of Brunswick", 104_166, ["Brunswick"]))).toContain("brunswick");
    expect(await keysOf(source(217276, "Jonas (TV series)", 73_980))).toEqual(["jonas"]);
  });

  it("keeps a common word for a name better known than the word's article", async () => {
    const homeland = await indexed(source(23594, "Homeland (TV series)", 1_569_270));
    expect(homeland.kept?.spellings.map((s) => s.matchKey)).toEqual(["homeland"]);
    expect(homeland.verdicts.keptForFame).toEqual(["homeland"]);
    expect((await indexed(source(24871, "Avatar (2009 film)", 2_217_324))).verdicts.keptForFame).toEqual(["avatar"]);
    expect(await keysOf(source(25173, "Titanic", 2_460_636))).toEqual(["titanic"]);
  });

  it("leaves out a common word whose article is better known, and a name left with no spelling", async () => {
    for (const [title, fame] of [["Dog (2022 film)", 197_592], ["Grain (magazine)", 2_436], ["Sunflower (song)", 98_844], ["Tango (2018 film)", 9_072]] as const) {
      const result = await indexed(source(1, title, fame));
      expect(result.kept, title).toBeNull();
      expect(result.verdicts.blocked).toEqual([matchKey(title.split(" (")[0]!)]);
    }
  });

  it("never blocks a spelling of more than one word", async () => {
    expect(await keysOf(source(1, "Grain Elevator", 10))).toEqual(["grainelevator"]);
  });
});

describe("the alias rules", () => {
  it("keep a common word that a disambiguated title gives the article, and apply the common-word rule to it", async () => {
    const appleInc = await indexed(source(312, "Apple Inc.", 2_212_014, ["Apple (company)"]));
    expect(appleInc.kept?.spellings.map((s) => s.matchKey)).toEqual(["appleinc", "apple"]);
    expect(appleInc.verdicts.keptForFame).toEqual(["apple"]);
  });

  it("leave out an alias that is a common word and not the name's own title", async () => {
    for (const [title, alias] of [["Ricky Ponting", "Punter"], ["Google Slides", "Presentations"], ["GFriend", "GirlFriend"]] as const) {
      const result = await indexed(source(2, title, 300_000, [alias]));
      expect(result.kept?.spellings.map((s) => s.matchKey), title).toEqual([matchKey(title)]);
      expect(result.verdicts.commonAliases).toEqual([matchKey(alias)]);
    }
  });

  it("leave out an alias of three letters or fewer unless it is the name's title or main redirect", async () => {
    for (const [title, alias] of [["Mississippi", "MS"], ["Conspiracy (TV series)", "co"], ["Eritrea", "ER"]] as const) {
      const result = await indexed(source(3, title, 700_000, [alias]));
      expect(result.verdicts.shortAliases, title).toEqual([matchKey(alias)]);
    }
    expect(await keysOf(source(23548, "NASA", 946_032, ["NASA"]))).toEqual(["nasa"]);
    expect(await keysOf(source(1065, "United Nations", 2_000_000, ["UN"], "UN"))).toEqual(["unitednations", "un"]);
  });

  it("leave out an alias that ends in a company's legal form, while a title keeps its own", async () => {
    const spotify = await indexed(source(689141, "Spotify", 900_000, ["Spotify AB", "Spotify Technology S.A."]));
    expect(spotify.kept?.spellings.map((s) => s.matchKey)).toEqual(["spotify"]);
    expect(spotify.verdicts.legalForms).toEqual(["spotifyab", "spotifytechnologysa"]);
    for (const alias of ["Siemens AG", "Siemens Aktiengesellschaft", "Siemens GmbH", "Acme, Inc.", "Acme Incorporated", "Acme Ltd", "Acme Limited", "Acme LLC", "Acme PLC", "Acme Co.", "Acme Corp", "Acme Corporation"])
      expect((await indexed(source(81230, "Siemens", 300_000, [alias]))).verdicts.legalForms, alias).toHaveLength(1);
    expect(await keysOf(source(312, "Apple Inc.", 2_212_014, ["Apple (company)"]))).toEqual(["appleinc", "apple"]);
    expect(await keysOf(source(4, "Boston Celtics", 900_000, ["Celtics"]))).toEqual(["bostonceltics", "celtics"]);
  });

  it("leave out a spelling denied by name", async () => {
    const obama = await indexed(source(76, "Barack Obama", 5_000_000, ["Barry Soetoro", "Barack Hussein Obama"]));
    expect(obama.kept?.spellings.map((s) => s.matchKey)).toEqual(["barackobama", "barackhusseinobama"]);
    expect(obama.verdicts.denied).toEqual(["barrysoetoro"]);
  });
});
