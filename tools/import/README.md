# Import tool

Fills the names index (`names`, `name_spellings`, #189). The puzzle pipeline of the game before 2.0 (packs, hints, the
Wikidata and TMDB adapters, batches) is gone.

- `src/names/`: the names rules applied to Wikidata and Wikipedia. On this branch it writes the dev and test seed,
  `apps/server/seeds/names.sql`: `pnpm --filter @initle/import run names seed` (`--refresh` fetches again; what it
  fetched is cached in `.cache/`, gitignored). The seed is never applied to production.
- `src/d1.ts`: D1 through wrangler in `apps/server` (its `wrangler.jsonc` names the database), for the production
  import. Reads are single SELECTs built with Drizzle (`readsOf`); a failed read is retried after a pause that grows.
  The one write is `applySql`, which applies a SQL file. "remote" is production, "local" the dev database.
- `src/apply.ts`: an import's SQL statements go into files (`planSqlFiles`: one, or numbered parts), are written
  (`writeSqlFiles`) and are applied in order (`applySqlFiles`) only once the owner has typed a confirmation
  (`confirmed`). Every statement must be safe to run again, so a run stopped partway is simply started again.

Before applying to production, take a restore point and note the bookmark it prints:
`pnpm --filter server exec wrangler d1 time-travel info DB`. To go back:
`pnpm --filter server exec wrangler d1 time-travel restore DB --bookmark=<bookmark>`.

Tests: `pnpm --filter @initle/import test` (no test calls wrangler or the network).
