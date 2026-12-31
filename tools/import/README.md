# Import tool

Turns titles from two sources into new puzzles: Wikidata (CC0) for the movies, worldmovies (World Cinema), tv, worldtv
(World TV), songs and books packs, and TMDB for bollywood. It finds popular titles (Wikidata: by sitelinks, how many
Wikipedias have a page on them; TMDB: by vote count), makes each title an answer and its director, author or performer
the hint, checks both with the game's own rules, and leaves out anything D1 already has. Nothing reaches the game until
the owner reviews the batch and publishes it.

One pipeline (build, review, publish: `build.ts`, `puzzle.ts`, `review.ts`, `publish.ts`) holds every rule; a pack's
titles come from its source adapter (`adapters.ts`), named in `packs.ts`. Each adapter registers itself under its key
(`wikidata-source.ts`, `tmdb-source.ts`; `sources.ts` loads them) and turns its source into the same `Title`
(`title.ts`).

Every title gets its popularity (sitelinks) and initials (the board's, core `initials()`). Since #144 (D20) `puzzles`
holds every title above a low bar, but Solo, rooms and the Daily play only a pack's titles at its bar
(`packs.min_popularity`); the rest are Daily 2.0's accepted answers (#135). The same run refreshes the popularity of
the puzzles D1 has, matched by source, else (written by hand) by answer; one with no match keeps what it has.

On Wikidata, every film is in exactly one of movies (American, in English or with no original language on Wikidata) and
worldmovies (every other film but Hindi cinema: Indian, in Hindi, not in English); every TV series in exactly one of tv
(in English or with no original language, from the US, UK, Canada, Australia, New Zealand or Ireland) and worldtv (every
other series). Bollywood is every film TMDB lists with Hindi as its original language and India as its country of origin.

A title is keyed by its Wikidata item (`puzzles.source`, `wikidata:Q…`) and, from TMDB, its IMDb id (`puzzles.imdb_id`,
migration 0023); a TMDB film Wikidata has no item for has the IMDb id alone. Each key is unique across all packs: build,
review and publish check both against every pack in D1 and the batch. A puzzle's id is `<pack>-<item number>`, or for an
IMDb-only title `<pack>-<10^12 + IMDb number>` (`titleNumber`), so the two never meet.

## TMDB

The bollywood pack uses the TMDB API under its terms of use (https://www.themoviedb.org/api-terms-of-use): free,
non-commercial use, with TMDB's notice and logo on the About page.

- Set `TMDB_TOKEN` to a TMDB API read access token (v4 "API Read Access Token") in the repo-root `.env` (copy `.env.example`) and load it with `set -a; . ./.env; set +a` before `fetch` or `build`
  of bollywood. It is read from the environment only; never commit it.
- Discover lists the films one release year at a time (a month at a time for a year past its 500 pages), then each
  film's details, credits and external ids: about 10,000 films, some 10,000 requests, at most 18 a second (a 429 waits
  out its Retry-After).
- Every answer is cached in `tools/import/.cache/tmdb` (gitignored) and reused for at most six months, the terms' limit;
  an older one is fetched again. `fetch bollywood --refresh` fetches everything again.
- No images are fetched or used.
- The answer is the film's romanised title: its original when TMDB has it in Latin letters (`Prem Sanyas`); else, of
  the English title and the plain-Latin alternative titles of India, Britain and the US (fetched only for such films),
  the one that sounds most like the Devanagari original (`Laapataa Ladies`, not the translation `Lost Ladies`;
  `Bajrangi Bhaijaan`, not `Brother Bajrangi`); the hint names its director, else its lead: "1998 Hindi film by Karan Johar",
  "1962 Hindi film starring Shammi Kapoor".
- Bollywood's popularity is a film's TMDB vote count, not sitelinks: once a TMDB batch is published, set its bar in votes
  (`UPDATE packs SET min_popularity = <votes> WHERE id = 'bollywood'`). The build refreshes the popularity of the
  bollywood puzzles D1 has to their vote count: matched by Wikidata item or IMDb id, else by the only film with the same
  answer and year. One with no match keeps its sitelinks.

**When:** once a year, to add what became popular since the last run.

## Steps

Run from the repo root. Reads of D1 are SELECTs on production unless you add `--local` (the dev database).

| Step | Command | What it does |
|---|---|---|
| 1. fetch | `pnpm --filter @initle/import import fetch all --refresh` | Fetches each pack's titles from its source (Wikidata: every title with 3+ sitelinks; TMDB: every film), cached in `tools/import/.cache`. Prints counts per threshold. |
| 2. build | `pnpm --filter @initle/import import build all` | Makes puzzles from the cache, drops what D1 has, writes a batch. |
| 3. review | `pnpm --filter @initle/import import review tools/import/batches/<batch>` | Checks the batch against D1 again and rewrites `review.md`. |
| 4. publish | `pnpm --filter @initle/import import publish tools/import/batches/<batch>` | Writes `publish.sql` (`publish-1.sql`, `publish-2.sql`, … past 10,000 titles). With `--remote`, applies them in order after you type a confirmation. |

- Name packs instead of `all` to do only some: `build movies tv`.
- `build --threshold N` sets the fewest sitelinks (or votes, for bollywood) for a puzzle (each pack has a default); `--limit N` caps puzzles
  per pack; `--out DIR` names the batch directory.
- Fetch takes every title with 3+ sitelinks (`FLOOR` in `src/packs.ts`); `--floor N` fetches only titles with N+ sitelinks, for a quick try.
  Ids come in ten pages per pack, one per last digit of the item number, so each page of the biggest list (every film,
  about 130k) stays well inside Wikidata's 60 s limit; a page that fails is retried with a growing pause. It is slow by
  design: a full run takes hours (each page scans the whole list, then details come 250 items a query).
- A pack's cache is reused only while the pack's queries are unchanged; change its items or hint and it's fetched again.
- The full import (#144): `fetch all --refresh`, then `build all --threshold 3` (every title with 3+ sitelinks). Only
  the ones at each pack's bar are played. Numbers must be whole and 1 or more; anything else is an error.

Packs (which source and titles, default threshold (the bar), hint wording) are the table in `src/packs.ts`.

## Owner steps

1. Run fetch, then build. Read `review.md` in the batch: what's new per pack, the counts at each threshold, and every
   reject with its reason. If a threshold looks wrong, build again with `--threshold`.
2. Remove any puzzle you don't want from `batch.json` (and fix a hint or about line if needed), then run review.
3. Take a restore point, and note the bookmark it prints:
   `pnpm --filter server exec wrangler d1 time-travel info DB`
4. Publish: `pnpm --filter @initle/import import publish tools/import/batches/<batch> --remote`, then type the
   confirmation it asks for. It reads `batch.json` strictly (a hand edit that isn't a batch is refused before any SQL is
   written), leaves out puzzles D1 already has, refuses a batch the game would reject, and
   refuses a pack whose bar (`packs.min_popularity`) is 0. Each INSERT is skipped if D1 has its source, so a run
   stopped partway (e.g. at the D1 Free plan's 100k rows written a day) can be run again: it adds only what's missing.
   Each title written counts its row plus its indexes.
5. If something is wrong, restore:
   `pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`

## Where things live

- `tools/import/.cache/<pack>.json`: raw Wikidata results; `tools/import/.cache/tmdb/`: TMDB's answers, one file each. `tools/import/batches/<date>-<packs>/`: `batch.json`
  (what publish reads), `batch.csv` (for a spreadsheet), `review.md`, `publish*.sql`. Both are gitignored: they hold
  answers, and the repo is public.
- `src/`: one module per step (`fetch.ts`, `build.ts`, `review.ts`, `publish.ts`), the pack table (`packs.ts`), the
  source adapters (`adapters.ts`, `sources.ts`; `wikidata-source.ts` with `ids.ts`, the paged id query, and the
  Wikidata client `wikidata.ts`; `tmdb-source.ts` with the TMDB client `tmdb.ts`), a title and its keys (`title.ts`),
  the rules that make a puzzle from a title (`puzzle.ts`), the batch and its schema (`batch.ts`), its files
  (`batch-files.ts`, `review-markdown.ts`), what D1 has and how a title is matched to it (`d1.ts`, `in-d1.ts`), and the
  source form (`source.ts`).
  `cli.ts` only reads the command line.
- Tests: `pnpm --filter @initle/import test`. `test/same-batch.test.ts` proves a fixed cache still gives the same
  batch, review and SQL, byte for byte. `test/packs.test.ts` and `test/ids.test.ts` run the packs' real queries on a
  SPARQL engine (Oxigraph) over made-up items: every film and series lands in exactly one pack. `test/tmdb-source.test.ts`
  runs the TMDB adapter on answers recorded from TMDB (`test/fixtures/tmdb`); no test calls TMDB.

## Names index

The names data is every English Wikipedia article whose Wikidata item is a specific person, place, work, brand or
product, organisation, team, event or character: one `entities` row each (its title as shown, short description,
entity class and English Wikipedia views over the year before the import), and one `entity_aliases` row for its label
and for each alias redirect and Wikidata English alias the rules let through, under each initials reading, with every
initials set in `initials` and every entity class in `entity_classes`. It has its own module,
`src/names/`, and its own command:
`pnpm --filter @initle/import run names <step>`, from the repo root (pnpm runs it in `tools/import`, so a batch is
named from there: `batches/names-<dump>`). The command gives Node a 16 GB heap (`--max-old-space-size=16000`): the
build holds every entity and its aliases at once, past 12 GB, and dies at Node's default 4 GB. Run it through the
command, not `tsx` alone. On a 16 GB Mac it swaps, and takes about an hour.

**When:** once a year, from the December dump of English Wikipedia (page views of the twelve months before it).

| Step | Command | What it does |
|---|---|---|
| 1. fetch | `names fetch --dump 20261201` | Downloads the dump's `page`, `page_props`, `redirect`, `linktarget` and `categorylinks` tables (7 GB), asks Wikidata (through QLever) which items are instances of which classes, and downloads a year of page views (12 files of about 4.5 GB), each cut to English Wikipedia's views per page and then deleted. Everything goes to `tools/import/.cache`, one directory per source; a step run again fetches only what's missing. |
| 2. build | `names build` | Writes `tools/import/batches/names-<dump>/`: `names-001.sql`, `names-002.sql`, … (100,000 entities each), `names.jsonl.gz` (every entity, for the seed) and `review.md` (counts per Wikidata class, the best known of each, 200 entities at random, today's puzzles the index covers). Reads today's puzzles from production D1 (SELECT only), or with `--local` from the dev database. |
| 2b. sql | `names sql batches/names-<dump>` | Only after a change to how names are written (a schema change): writes the SQL files again from the build's `names.jsonl.gz`, in minutes instead of a build's hour, and forgets what was applied. |
| 3. seed | `names seed batches/names-<dump>` | Writes `apps/server/seeds/names.sql`, the dev and e2e seed: the 200 best-known entities of each Wikidata class. Commit it. |
| 4. publish | `names publish batches/names-<dump> [--remote]` | Without `--remote`, a dry run: the counts, a few entities, and about how many D1 rows a first publish writes. With it, applies every file in order after you type the confirmation, recording each in `applied-remote.txt`; run again after a failure and it carries on from the first file not applied. |

- **Which names**: `src/names/name-wikidata-classes.ts` lists the allowed Wikidata classes (an item counts if it is an
  instance of one, or of any subclass) and the denied ones. An item that is itself a class (it has a "subclass of") is
  a class item, never a name,
  unless it is an instance of a proper-name class (war, holiday, programming language, fictional character, …):
  World War II, Christmas and JavaScript are also filed as classes. Change the lists, then run fetch (it asks only
  for the changed classes) and build again.
- **Which redirects**: `src/names/alias-redirects.ts` keeps a redirect only when editors tagged it as another name
  ("Redirects from alternative names", "… from initialisms", …) and not as a misspelling, a subtopic, a member and the like.
- **Common words** (`src/names/common-words.ts`): a common word is one of the 50,000 most frequent words of English
  film subtitles (hermitdave/FrequencyWords, OpenSubtitles 2018) that is also in the ENABLE dictionary, which leaves
  out the names subtitles are full of (Jonas, Brunswick): 32,641 words. Both lists are downloaded at a pinned commit and
  checked by SHA-256. A one-word spelling that is a common word counts when the word's own Wikipedia article (exactly
  that title, or its singular or plural, directly or by a redirect) is the name itself (Sun, Friends), or when the
  owner allowed it (`src/names/allowed-words.ts`: Queen, Apple). Otherwise it counts only when the word is past the
  5,000 most frequent, the name is well known (100,000 views a year) and the name is better known than the word's
  pages (its title's page, a disambiguation page included, a redirect's target and that article): Jaws, but not
  House or King. `review.md` lists the best-known names that lost a word, for the owner to allow.
- **Aliases** (`src/names/indexed-entity.ts`): an alias that is a common word counts only when it is the name's own title
  or a disambiguated title of its article ("Apple (company)"), or the word's article is the name; an alias of three
  letters or fewer counts only when it is the name's title, most viewed redirect or the initials of its title (NASA,
  SRK for Shah Rukh Khan, but not "MS" for Mississippi); a company's stock ticker (Wikidata, `stock-tickers.tsv`)
  never counts. An alias that is another name's own title, with that article at the title, is that name's alone:
  "South America" isn't South Park's (`src/names/title-owners.ts`).
- **Short names** (`src/names/short-names.ts`): a place's title before its first comma ("Yonkers" of "Yonkers, New
  York"), a company's without its legal form ("Tesla" of "Tesla, Inc."), a club's without its form ("Real Madrid" of
  "Real Madrid CF") is one more spelling, under the same rules.
- **Initials alone**: a spelling that is only its own initials ("C.A.R." spelt "car", initials CAR; "A$" spelt "a")
  never counts: typing a round's initials must not score. The common-word rule reads a word however its letters
  split ("Ra:IN" is "rain").
- **Denied spellings** (`src/names/denied-spellings.ts`): insults and vandalism found in Wikidata's aliases, by name.
  Add a line when a review shows one. `review.md` lists samples of every rule's work.
- **Details for the reveal**: each alias keeps its text as written; each entity gets its article's short description
  (`page_props`) and an entity class (`src/names/entity-classes.ts`: our own broad groups, the first whose Wikidata
  classes the item's fit, else "other").
- **Sources and licences**: Wikipedia's dumps (CC BY-SA; the import keeps titles, which are facts) from
  dumps.wikimedia.org and its mirror mirror.accum.se; Wikidata (CC0) through QLever (qlever.dev, which allows 600 s of
  query time an hour; the import waits when it's used up); Wikimedia's page view dumps (CC0); the ENABLE word list (public domain); hermitdave/FrequencyWords (CC BY-SA 4.0; the import keeps the words, which are facts). Downloads use the
  project's User-Agent, at most two connections to dumps.wikimedia.org and three to the mirror, and resume where they
  stopped.
- **Idempotent**: each SQL file upserts its entities by Wikidata item and their aliases by (entity, initials, match
  key), so a file applied twice, or a publish stopped partway and run again, leaves the same rows. An entity's `id`
  stays the same across yearly imports. An import alias a new build no longer makes is removed (`deleted_at`), and so
  are the import aliases of an entity production has that the batch hasn't (`removed-entities.sql`); rows are never
  deleted, as answers refer to them.
- **What the import never touches**: rows of source `manual` (entities and aliases the review tool adds), and anything
  removed: an alias with `deleted_at` is never revived or rewritten, and a removed entity gets no alias and stays
  removed.

### Owner steps (the full index in the dev database)

The seed has only the best-known entities (about 5,000); to play with all of them, load the whole batch into a dev D1
(about 1.5 GB; about 20 minutes here). `--persist-to` points at another checkout's dev database, so the checkout you
play in needn't have this tool:

1. Stop `pnpm dev` in the checkout you play in.
2. In that checkout, bring its dev database up to date: `pnpm --filter server exec wrangler d1 migrations apply DB --local`.
3. From a checkout with this tool:
   `pnpm --filter @initle/import run names publish <batch dir> --local --persist-to <that checkout>/apps/server/.wrangler/state`,
   then type the confirmation. If it stops, run it again: it carries on.
4. `pnpm dev` again. It loads the seed only when the dev database has no more entities than the seed
   (`apps/server/scripts/seed-names.mjs`), so a restart keeps the full data.

To load it again (a new build, or a fresh dev database), delete the batch's `applied-local*.txt` first.

### Owner steps (production)

Production D1 must be on Workers Paid: the first publish writes tens of millions of rows (the dry run says how many),
past the free plan's 100,000 a day.

1. `names fetch --dump <the latest December dump>`, then `names build`. Read `review.md`; tune `name-wikidata-classes.ts` and build again if needed.
2. `names publish batches/names-<dump>` (dry run): check the counts.
3. Take a restore point and note the bookmark: `pnpm --filter server exec wrangler d1 time-travel info DB`.
4. `names publish batches/names-<dump> --remote` and type the confirmation. If it stops, run it again.
5. Verify the counts match the dry run's:
   `pnpm --filter server exec wrangler d1 execute DB --remote --command "SELECT (SELECT COUNT(*) FROM entities) AS entities, (SELECT COUNT(*) FROM live_entity_aliases) AS aliases"`
   (entities may be more than the batch's: entities no longer in it keep their row; live aliases are the batch's plus
   any manual ones).
6. If something is wrong, restore: `pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`.
7. `names seed batches/names-<dump>` and commit the new seed.
