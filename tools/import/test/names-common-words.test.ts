import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchKey } from "@initle/core";
import { describe, expect, it } from "vitest";
import { type OrdinaryWords, readCommonWords, titlesOf } from "../src/names/common-words";
import { ALLOWED_WORDS } from "../src/names/allowed-words";
import { DENIED_SPELLINGS, type SpellingOfName } from "../src/names/denied-spellings";
import { type NameKind, OTHER_KIND } from "../src/names/name-kinds";
import { indexName, type NameSource, type SpellingRules } from "../src/names/indexed-name";

// The two lists as they are written: the frequency list ("word count", most frequent first) has names; ENABLE has
// almost none ("yonkers" is in it, as the plural of "yonker", a youngster). Each word is at its line in en_50k.
const FREQUENT_RANKS: [string, number][] = [
  ["you", 1], ["and", 8], ["house", 213], ["run", 322], ["friends", 340], ["dog", 538], ["king", 558], ["sun", 842],
  ["girlfriend", 966], ["queen", 1014], ["er", 1115], ["paris", 1169], ["apple", 2628], ["victoria", 3800],
  ["homeland", 5731], ["jonas", 6313], ["grain", 6454], ["tango", 7899], ["portland", 9113], ["titanic", 10012],
  ["jaws", 10162], ["avatar", 10589], ["sunflower", 20017], ["yonkers", 27818], ["brunswick", 33021],
  ["presentations", 33893], ["punter", 34500], ["samara", 34928],
];
const FREQUENT_LINES = Array.from({ length: 35_000 }, (_, i) => `filler${i} 1`);
for (const [word, rank] of FREQUENT_RANKS) FREQUENT_LINES[rank - 1] = `${word} 1`;
const ENABLE_WORDS = ["you", "and", "house", "run", "king", "queen", "yonkers", "friends", "dog", "sun", "apple", "titanic", "avatar", "homeland", "grain", "tango", "sunflower", "samara", "punter", "presentations", "girlfriend", "er", "paris", "victoria", "jaws"];

// Each word's own pages: its article's Wikidata item (null for a disambiguation page) and the pages' fame. The kinds'
// fames are made up, the rest are the December 2026 build's; "sunflower" is the article "Common sunflower" by the
// redirect "Sunflower", "yonkers" the city by "Yonkers".
const MEANINGS: [string, number | null, number][] = [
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
  ["apple", 89, 941_220],
  ["avatar", 83090, 400_000],
  ["paris", 90, 1_762_764],
  ["house", 3947, 136_080],
  ["king", 12097, 147_342],
  ["run", null, 18_600],
  ["queen", null, 63_336],
  ["jaws", null, 22_296],
  ["and", null, 43_326],
  ["victoria", null, 38_664],
  ["portland", null, 25_740],
];
// Paris, the word's own article, is itself a name.
const NAME_MEANINGS = new Set(["paris"]);

async function commonWords(): Promise<Map<string, number>> {
  const dir = await mkdtemp(join(tmpdir(), "names-words-"));
  await writeFile(join(dir, "en_50k.txt"), FREQUENT_LINES.join("\n"));
  await writeFile(join(dir, "enable1.txt"), ENABLE_WORDS.join("\n"));
  return new Map([...(await readCommonWords(dir))].map(([key, common]) => [key, common.rank]));
}

async function rules(): Promise<SpellingRules> {
  const words: OrdinaryWords = { common: await commonWords(), meanings: new Map(MEANINGS.map(([word, item, fame]) => [word, { item, fame, isName: NAME_MEANINGS.has(word) }])) };
  const byName = (list: readonly SpellingOfName[]) => new Map(list.map((d) => [d.wikidataId, new Set([matchKey(d.spelling)])]));
  return { words, denied: byName(DENIED_SPELLINGS), allowedWords: byName(ALLOWED_WORDS), tickers: new Map([[478214, new Set(["tsla"])]]) };
}

const source = (wikidataId: number, title: string, fame: number, aliases: string[] = [], mainRedirect: string | null = null): NameSource => ({
  wikidataId,
  title,
  details: { description: null, kind: OTHER_KIND, year: null, country: null },
  label: null,
  aliases,
  mainRedirect,
  fame,
  redirectViews: new Map(),
});

const place = (wikidataId: number, title: string, fame: number, kind: NameKind = "city", aliases: string[] = []): NameSource => ({
  ...source(wikidataId, title, fame, aliases),
  details: { description: null, kind, year: null, country: null },
});

async function indexed(name: NameSource) {
  return indexName(name, await rules())!;
}

const keysOf = async (name: NameSource) => (await indexed(name)).kept?.spellings.map((s) => s.matchKey) ?? [];

describe("common words", () => {
  it("are frequent words that are in the dictionary, which leaves out the names subtitles are full of", async () => {
    const common = await commonWords();
    for (const word of ["friends", "punter", "presentations", "girlfriend"]) expect(common.has(word), word).toBe(true);
    expect(common.get("house")).toBe(213);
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

  it("blocks a common word however its letters split into words, as Ra:IN does 'rain'", async () => {
    for (const title of ["K.ING", "Ho-Use"]) expect((await indexed(source(1, title, 1_674))).kept, title).toBeNull();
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

describe("a short name: a place's title before its first comma", () => {
  it("is a spelling of the place, as written, beside the full title", async () => {
    const yonkers = await indexed(place(128114, "Yonkers, New York", 283_134));
    expect(yonkers.kept?.spellings.map((s) => [s.initials, s.matchKey, s.spelling])).toEqual([
      ["YNY", "yonkersnewyork", "Yonkers, New York"],
      ["Y", "yonkers", "Yonkers"],
    ]);
    expect(yonkers.verdicts.shortNames).toEqual(["Yonkers"]);
    expect(await keysOf(place(28942219, "Mount Willoughby, South Australia", 1_224))).toContain("mountwilloughby");
  });

  it("is for every kind of place, and no other kind of name", async () => {
    expect(await keysOf(place(1, "Hollywood Bowl, Los Angeles", 1_000, "building"))).toContain("hollywoodbowl");
    expect(await keysOf(place(2, "Lake Tahoe, California", 1_000, "place"))).toContain("laketahoe");
    expect(await keysOf(place(3, "Crosby, Stills, Nash & Young", 1_000, "band"))).not.toContain("crosby");
    expect(await keysOf(place(4, "Paris, Texas", 538_224, "film"))).not.toContain("paris");
    expect(await keysOf(source(5, "Smith, Jones", 1_000))).not.toContain("smith");
  });

  it("is given to each place it names: Portland, Oregon and Portland, Maine", async () => {
    expect(await keysOf(place(6106, "Portland, Oregon", 850_974))).toContain("portland");
    expect(await keysOf(place(49201, "Portland, Maine", 416_232))).toContain("portland");
  });

  it("may be the name of a better-known name: Paris, Texas spells 'paris'", async () => {
    expect(await keysOf(place(830149, "Paris, Texas", 128_742))).toContain("paris");
  });

  it("follows the common-word rule when the word's article isn't a name: 'victoria' is among the most frequent words", async () => {
    const british = await indexed(place(2132, "Victoria, British Columbia", 411_900));
    expect(british.kept?.spellings.map((s) => s.matchKey)).toEqual(["victoriabritishcolumbia"]);
    expect(british.verdicts.blocked).toEqual(["victoria"]);
    expect(british.verdicts.shortNames).toEqual([]);
  });

  it("is left out when denied for its place", async () => {
    const denied = { ...(await rules()), denied: new Map([[9, new Set(["mountfuji"])]]) };
    const fuji = indexName(place(9, "Mount Fuji, Japan", 1_000), denied)!;
    expect(fuji.kept?.spellings.map((s) => s.matchKey)).toEqual(["mountfujijapan"]);
    expect(fuji.verdicts.shortNames).toEqual([]);
  });
});

describe("a short name: a company's or a club's title without its legal form", () => {
  it("is a spelling of companies and clubs, and of no other kind of name", async () => {
    expect(await keysOf(place(478214, "Tesla, Inc.", 4_000_000, "company"))).toEqual(["teslainc", "tesla"]);
    expect(await keysOf(place(483915, "Nike, Inc.", 1_000_000, "company"))).toContain("nike");
    expect(await keysOf(place(8682, "Real Madrid CF", 2_000_000, "team"))).toEqual(["realmadridcf", "realmadrid"]);
    expect(await keysOf(place(187278, "Monsters, Inc.", 1_000_000, "film"))).toEqual(["monstersinc"]);
  });

  it("follows the common-word rule", async () => {
    const appleInc = await indexed(place(312, "Apple Inc.", 2_212_014, "company"));
    expect(appleInc.verdicts.shortNames).toEqual(["Apple"]);
    const acme = await indexed(place(5, "House Inc.", 2_000_000, "company"));
    expect(acme.kept?.spellings.map((s) => s.matchKey)).toEqual(["houseinc"]);
    expect(acme.verdicts.blocked).toEqual(["house"]);
  });
});

describe("the most frequent words", () => {
  it("are no name's spelling, however well known the name, unless the word's article is the name", async () => {
    for (const [title, fame] of [["House (TV series)", 1_592_262], ["King (2025 film)", 1_673_898], ["Run (2020 film)", 527_514], ["And (album)", 3_648]] as const) {
      const result = await indexed(source(6, title, fame));
      expect(result.kept, title).toBeNull();
      expect(result.verdicts.blocked).toEqual([matchKey(title.split(" (")[0]!)]);
    }
    expect(await keysOf(source(79784, "Friends", 1_716_318))).toEqual(["friends"]);
    expect(await keysOf(source(525, "Sun", 2_402_094))).toEqual(["sun"]);
  });

  it("count for a name the owner allowed: Queen, Apple", async () => {
    expect(await keysOf(source(15862, "Queen (band)", 1_800_558))).toEqual(["queen"]);
    expect(await keysOf(source(312, "Apple Inc.", 2_212_014, ["Apple (company)"]))).toEqual(["appleinc", "apple"]);
    expect((await indexed(source(7, "Queen (film)", 900_000))).kept).toBeNull();
  });
});

describe("a word whose title is a disambiguation page", () => {
  it("counts past the most frequent words for a well-known name: Jaws", async () => {
    expect(await keysOf(source(189875, "Jaws (film)", 1_053_120))).toEqual(["jaws"]);
    expect((await indexed(source(8, "Jaws (character)", 66_350))).verdicts.blocked).toEqual(["jaws"]);
  });
});

describe("spellings of a name's initials alone", () => {
  it("are left out, so typing a round's initials never scores", async () => {
    const car = await indexed(source(929, "Central African Republic", 856_050, ["C.A.R."]));
    expect(car.kept?.spellings.map((s) => s.matchKey)).toEqual(["centralafricanrepublic"]);
    expect(car.verdicts.speltByInitials).toEqual(["car"]);
    for (const title of ["L.O.V.E.", "T.I.M.E.", "G.o.d", "C-I-T-Y", "A N D"]) expect((await indexed(source(9, title, 1_000))).verdicts.speltByInitials, title).toContain(matchKey(title));
  });

  it("keep a word of its own initial: NASA", async () => {
    expect(await keysOf(source(23548, "NASA", 946_032))).toEqual(["nasa"]);
  });

  it("are left out at one letter too: typing 'a' in an A round doesn't score Australian dollar", async () => {
    const dollar = await indexed(source(259502, "Australian dollar", 224_112, ["A$"], "A$"));
    expect(dollar.kept?.spellings.map((s) => s.matchKey)).toEqual(["australiandollar"]);
    expect(dollar.verdicts.speltByInitials).toEqual(["a"]);
  });
});

describe("short aliases", () => {
  it("count when they are the initials of the name's title: SRK", async () => {
    expect(await keysOf(source(9535, "Shah Rukh Khan", 3_000_000, ["SRK"]))).toEqual(["shahrukhkhan", "srk"]);
  });

  it("are left out when they aren't: an airport's code", async () => {
    const bozeman = await indexed(source(2, "Bozeman Yellowstone International Airport", 50_000, ["BZN"]));
    expect(bozeman.verdicts.shortAliases).toEqual(["bzn"]);
  });
});

describe("stock tickers", () => {
  it("are left out of a company's aliases", async () => {
    const tesla = await indexed(place(478214, "Tesla, Inc.", 4_000_000, "company", ["TSLA", "Tesla Motors"]));
    expect(tesla.kept?.spellings.map((s) => s.matchKey)).toEqual(["teslainc", "tesla", "teslamotors"]);
    expect(tesla.verdicts.tickers).toEqual(["tsla"]);
  });
});

describe("a person's alias written surname first", () => {
  it("is left out, so Kelly Slater doesn't fit SRK", async () => {
    const slater = await indexed(place(311, "Kelly Slater", 500_000, "person", ["Slater, R. Kelly", "Slater, Robert Kelly", "Robert Kelly Slater"]));
    expect(slater.kept?.spellings.map((s) => s.matchKey)).toEqual(["kellyslater", "robertkellyslater"]);
    expect(slater.verdicts.surnameFirst).toEqual(["slaterrkelly", "slaterrobertkelly"]);
  });

  it("is only a person's, and only when the part before the comma is the surname", async () => {
    expect(await keysOf(place(10, "Kelly Slater", 500_000, "film", ["Slater, Kelly"]))).toContain("slaterkelly");
    expect(await keysOf(place(12, "John Smith", 500_000, "person", ["Brown, John"]))).toContain("brownjohn");
  });
});

describe("a spelling's fame", () => {
  it("is the name's for its title and short name", async () => {
    const tesla = await indexed(place(478214, "Tesla, Inc.", 1_315_584, "company"));
    expect(tesla.kept?.spellings.map((s) => s.fame)).toEqual([1_315_584, 1_315_584]);
  });

  it("is an initials alias's own redirect views, else 0: SRK counts, but PL doesn't rank with Premier League", async () => {
    const khan = await indexed({ ...source(9535, "Shah Rukh Khan", 2_055_912, ["SRK"]), redirectViews: new Map([["srk", 30_000]]) });
    expect(khan.kept?.spellings.map((s) => [s.matchKey, s.fame])).toEqual([["shahrukhkhan", 2_055_912], ["srk", 30_000]]);
    const league = await indexed(source(9448, "Premier League", 4_000_000, ["PL"]));
    expect(league.kept?.spellings.map((s) => [s.matchKey, s.fame])).toEqual([["premierleague", 4_000_000], ["pl", 0]]);
  });

  it("is an alias's own redirect views, else 0, so Rasputin's title outranks his aliases and Bangalore still names Bengaluru", async () => {
    const rasputin = await indexed({ ...source(43989, "Grigori Rasputin", 1_200_000, ["Rasputin", "Rasputin the Mad Monk"]), redirectViews: new Map([["rasputin", 90_000]]) });
    expect(rasputin.kept?.spellings.map((s) => [s.matchKey, s.fame])).toEqual([["grigorirasputin", 1_200_000], ["rasputin", 90_000], ["rasputinthemadmonk", 0]]);
    const bengaluru = await indexed({ ...source(1355, "Bengaluru", 1_011_198, ["Bangalore"]), redirectViews: new Map([["bangalore", 400_000]]) });
    expect(bengaluru.kept?.spellings.map((s) => [s.matchKey, s.fame])).toEqual([["bengaluru", 1_011_198], ["bangalore", 400_000]]);
  });
});
