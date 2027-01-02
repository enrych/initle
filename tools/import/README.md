# Import tool

Fills the names data (`entity_classes`, `entities`, `entity_aliases`, `initials`, #189, #272). The puzzle pipeline of
the game before 2.0 (packs, hints, the TMDB adapter, puzzle batches) is gone.

- `src/names/`: the names rules applied to Wikidata and Wikipedia, and its own command (below).
- `src/reviews/`: the owner's decisions on players' reports (`entry_reviews`), and its own command (below).
- `src/initials/` and `src/settings/`: the initials' stored counts of well-known entities, and the setting that changes
  them, each with its own command (below, "Well-known counts").
- `src/d1.ts`: D1 through wrangler in `apps/server` (its `wrangler.jsonc` names the database). Reads are single
  SELECTs built with Drizzle; a failed read is retried after a pause that grows. Two writes: `applySql` applies a SQL
  file through D1's import path, which **locks production D1 while it runs** (players' requests fail with "Currently
  processing a long-running import"); `applyStatements` applies a few statements all or none, to production as one
  batch through D1's query API (`src/d1-query-api.ts`, one transaction, no lock), with the repo root's `.env`
  (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_D1_TOKEN`; `.env.example`).

Before applying to production, take a restore point and note the bookmark it prints:
`pnpm --filter server exec wrangler d1 time-travel info DB`. To go back:
`pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`.

Tests: `pnpm --filter @initle/import test` (no test calls wrangler or the network).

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
| 2. build | `names build` | Writes `tools/import/batches/names-<dump>/`: `names-001.sql`, `names-002.sql`, … (100,000 entities each), `names.jsonl.gz` (every entity, for the seed) and `review.md` (counts per Wikidata class, the best known of each, 200 entities at random). |
| 2b. sql | `names sql batches/names-<dump>` | Only after a change to how names are written (a schema change): writes the SQL files again from the build's `names.jsonl.gz`, in minutes instead of a build's hour, and forgets what was applied. |
| 3. seed | `names seed batches/names-<dump>` | Writes `apps/server/seeds/names.sql`, the dev and e2e seed: the 200 best-known entities of each Wikidata class. Commit it. |
| 4. publish | `names publish batches/names-<dump> [--remote]` | Without `--remote`, a dry run: the counts, a few entities, and about how many D1 rows a first publish writes. With it, applies every file in order after you type the confirmation, recording each in `applied-remote.txt`; run again after a failure and it carries on from the first file not applied. Once the last file is applied, it recounts every initials' well-known entities (`initials recount`, below); if it stops there, run `initials recount`. |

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
- **What the import never touches**: rows of source `manual` (entities and aliases the review and entities tools add), and anything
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
4. Off-peak, `names publish batches/names-<dump> --remote` and type the confirmation. If it stops, run it again.
   It applies each file through D1's import path, which locks the database while it runs: players' requests fail
   until it is done.
5. Verify the counts match the dry run's:
   `pnpm --filter server exec wrangler d1 execute DB --remote --command "SELECT (SELECT COUNT(*) FROM entities) AS entities, (SELECT COUNT(*) FROM live_entity_aliases) AS aliases"`
   (entities may be more than the batch's: entities no longer in it keep their row; live aliases are the batch's plus
   any manual ones).
6. If something is wrong, restore: `pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`.
7. `names seed batches/names-<dump>` and commit the new seed.

## Review queue

Players report entries from a reveal: "Should count" on one that didn't, "Shouldn't count" on an entity named.
`entry_reviews` counts them per initials, entry, reason and entity. Decide them, production unless `--local`, each
write after a typed confirmation:

- `pnpm --filter @initle/import run reviews list`: the undecided reports, the commonest first.
- `pnpm --filter @initle/import run reviews accept <id> --entity <entities.id> --alias "Red Panda"`: a should_count
  becomes a `manual` alias of that entity under the report's initials (the alias as it should be written: the entry
  in other capitals or punctuation).
- `pnpm --filter @initle/import run reviews accept <id> --new-entity --label "CaratLane" --class brand [--description "Indian jewellery brand"]`:
  a should_count of something the index hasn't (the import left it out, or never had it) becomes a live `manual`
  entity, as `entities add` makes one (below), its label the entry as it should be written and fitting the report's
  initials. Check first that the index hasn't it under another spelling: if it has, accept onto that entity with
  `--entity` instead. To add the real name behind a misspelled report, use `entities add` and reject the report.
- `pnpm --filter @initle/import run reviews accept <id>`: a should_not_count removes the alias its entry counted by
  (`deleted_at`); another entity with that alias, if any, counts instead.
- `pnpm --filter @initle/import run reviews reject <id>`: nothing changes but the decision.
- Add `--note "Chemical element: substances aren't proper names."` to `accept` or `reject` to keep why (1 to 500
  characters). `pnpm --filter @initle/import run reviews decided` lists past decisions with their notes, the latest
  first: read it before deciding a report like one already decided.

The change and the decision are applied all or none, each statement guarded by the report being undecided: applied
twice, the second does nothing. An accept also recounts the report's initials' well-known entities in the same batch. On production they go as one batch through D1's query API, which doesn't lock the
database, so decide at any time; it needs the repo root's `.env` (`.env.example`).

## Entities added by hand

An entity the index hasn't (the import left it out, or never had it), added without a player's report, production
unless `--local`:

- `pnpm --filter @initle/import run entities add --label "Nestasia" --class brand [--description "Indian home-decor brand"]`:
  a live `manual` entity, its label its one alias under each of the label's initials readings (core's `spellingsOf`:
  "Spider-Man" counts for S and SM). `--class` is one of `src/names/entity-classes.ts`'s. It has no Wikidata item or
  views, so the reveal shows no Wikipedia link, and it counts whatever the answer bar. The import never touches it.
- Refused: a label that already counts under its initials (it says as which entity), a class that isn't an entity
  class, and a label with no initials (digits or another script).

It prints its SQL and applies it after you type "decide"; anything else applies nothing. The entity and its aliases
go all or none, with a recount of their initials' well-known entities, the entity only while no live alias has its label and its id still free, so applied twice the second
does nothing. On production they go as one batch through D1's query API, which doesn't lock the database; it needs the
repo root's `.env` (`.env.example`).

## Well-known counts

Each initials stores how many well-known entities it has (`initials.well_known_count`, #359): live entities of at least
`well_known_min_views` views with a live alias under it, each once. `@initle/db`'s `well-known-count.ts` is the one
definition. Every write that changes it recounts: `names publish` every initials at its end, `reviews accept` and
`entities add` the initials they touch, in their batch. Production unless `--local`, after you type "decide":

- `pnpm --filter @initle/import run initials recount`: every initials, in slices of consecutive ids of about 100,000
  live aliases each (`src/initials/recount.ts`), one statement a batch: one statement over all 7.65M aliases would
  risk D1's 30 s query limit. It writes only the counts that changed (D1 counts a changed row twice: the row and the
  `initials_well_known_count` index). On production each slice goes through D1's query API, which doesn't lock the
  database, so run it at any time; stopped partway, run it again. It needs the repo root's `.env` (`.env.example`).
- `pnpm --filter @initle/import run settings set-well-known-min-views 200000`: **the only way to change
  `well_known_min_views`.** It writes the setting, then runs the recount; until it ends, initials not yet recounted
  keep their count by the old value. An `UPDATE settings` alone leaves every count stale.

## Dailies

A date's Daily is drawn by its first request, unless the owner wrote it ahead: hand-picked initials for a theme, a
birthday or a viral moment, or initials that were the Daily before. The draw never replaces a date's row. Reads
production unless `--local`:

- `pnpm --filter @initle/import run dailies list`: the Dailies from today (UTC) on.
- `pnpm --filter @initle/import run dailies set 2027-02-14 RJ [--remote | --local]`: makes RJ the Daily of that date,
  replacing a drawn one. Only a date no player is on yet (from the day after tomorrow, UTC) and without games, and only initials an
  alias has. Prints its SQL; applies it with `--remote` (production) or `--local` after you type the confirmation, a dry
  run without either. On production it goes through D1's query API, which doesn't lock the database, so set at any
  time; it needs the repo root's `.env` (`.env.example`).
