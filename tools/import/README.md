# Import tool

Turns Wikidata (CC0) into new puzzles for the movies, bollywood, tv, songs and books packs. It finds popular items
(by sitelinks: how many Wikipedias have a page on them), makes each title an answer and its director, author or
performer the hint, checks both with the game's own rules, and leaves out anything the pack already has. Nothing
reaches the game until the owner reviews the batch and publishes it.

Every title gets its popularity (sitelinks) and initials (the board's, core `initials()`). Since #144 (D20) `puzzles`
holds every title above a low bar, but Solo, rooms and the Daily play only a pack's titles at its bar
(`packs.min_popularity`); the rest are Daily 2.0's accepted answers (#135). The same run refreshes the popularity of
the puzzles D1 has, matched by source, else (written by hand) by answer; one with no match keeps what it has.

**When:** once a year, to add what became popular since the last run.

## Steps

Run from the repo root. Reads of D1 are SELECTs on production unless you add `--local` (the dev database).

| Step | Command | What it does |
|---|---|---|
| 1. fetch | `pnpm --filter @initle/import import fetch all --refresh` | Queries Wikidata, caches the items in `tools/import/.cache`. Prints counts per threshold. |
| 2. build | `pnpm --filter @initle/import import build all` | Makes puzzles from the cache, drops what D1 has, writes a batch. |
| 3. review | `pnpm --filter @initle/import import review tools/import/batches/<batch>` | Checks the batch against D1 again and rewrites `review.md`. |
| 4. publish | `pnpm --filter @initle/import import publish tools/import/batches/<batch>` | Writes `publish.sql` (`publish-1.sql`, `publish-2.sql`, … past 10,000 titles). With `--remote`, applies them in order after you type a confirmation. |

- Name packs instead of `all` to do only some: `build movies tv`.
- `build --threshold N` sets the fewest sitelinks for a puzzle (each pack has a default); `--limit N` caps puzzles
  per pack; `--out DIR` names the batch directory.
- `fetch --bulk` fetches ids in pages, for lists too big for one answer (thousands of items at a low floor, e.g.
  Daily 2.0's accepted answers, #135). It is slow by design: one query every 2 s.
- The full import (#144): `fetch all --refresh --bulk --floor 3`, then `build all --threshold 3` (every title with 3+
  sitelinks). Only the ones at each pack's bar are played.

Packs (which Wikidata items, popularity floor and default, hint wording) are the table in `src/packs.ts`.

## Owner steps

1. Run fetch, then build. Read `review.md` in the batch: what's new per pack, the counts at each threshold, and every
   reject with its reason. If a threshold looks wrong, build again with `--threshold`.
2. Remove any puzzle you don't want from `batch.json` (and fix a hint or about line if needed), then run review.
3. Take a restore point, and note the bookmark it prints:
   `pnpm --filter server exec wrangler d1 time-travel info DB`
4. Publish: `pnpm --filter @initle/import import publish tools/import/batches/<batch> --remote`, then type the
   confirmation it asks for. It leaves out puzzles D1 already has, refuses a batch the game would reject, and
   refuses a pack whose bar (`packs.min_popularity`) is 0. Each INSERT is skipped if D1 has its source, so a run
   stopped partway (e.g. at the D1 Free plan's 100k rows written a day) can be run again: it adds only what's missing.
   Each title written counts its row plus its indexes.
5. If something is wrong, restore:
   `pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`

## Where things live

- `tools/import/.cache/<pack>.json`: raw Wikidata results. `tools/import/batches/<date>-<packs>/`: `batch.json`
  (what publish reads), `batch.csv` (for a spreadsheet), `review.md`, `publish*.sql`. Both are gitignored: they hold
  answers, and the repo is public.
- `src/`: one module per step (`fetch.ts`, `build.ts`, `review.ts`, `publish.ts`, plus `bulk.ts`), the pack table
  (`packs.ts`), the rules that make a puzzle from an item (`puzzle.ts`), the batch files (`batch.ts`), and the
  Wikidata and D1 clients (`wikidata.ts`, `d1.ts`). `cli.ts` only reads the command line.
- Tests: `pnpm --filter @initle/import test`. `test/same-batch.test.ts` proves a fixed cache still gives the same
  batch, review and SQL, byte for byte.
