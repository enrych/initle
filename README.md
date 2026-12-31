<p align="center">
  <a href="https://initle.enry.ch"><img src="apps/web/public/og.png" alt="Initle" width="600"></a>
</p>

<h3 align="center">Name as many proper names as you can for the initials. Solo, daily, or with your friends.</h3>

<p align="center">
  <a href="https://initle.enry.ch"><strong>Play now</strong></a>
</p>

<p align="center">
  <a href="https://github.com/enrych/initle/actions/workflows/ci.yml"><img src="https://github.com/enrych/initle/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://initle.enry.ch"><img src="https://img.shields.io/badge/play-initle.enry.ch-111?logo=googlechrome&logoColor=white" alt="Live site"></a>
</p>

## Why Initle exists

It started on the evening of 30 August 2025 with a BookMyShow notification: "Catch IKWYDLS on Stream". Decoding it (*I Know What You Did Last Summer*) was fun, and that felt like a game. Building began the next day, with the tagline "Every letter counts!".

From there it grew into a party game for game nights, where half the evening used to go into getting everyone to install the same app. Initle runs in any phone browser, with nothing to install and no account to make. It's part of [Enrych](https://enry.ch/about): small tools that are free, respect your privacy, and do one thing well.

## How it plays

Every game shows a set of initials, like **B B**. Name as many proper names as you can that fit them before the time runs out: Breaking Bad, Big Ben, Bugs Bunny.

A name counts when it is one specific person, place or thing (a film, song, book, show, game, character, place, brand or product, company, team or event) and not a kind of thing: if you can say "a ___" about it, it doesn't count. Every word counts toward the initials (*The Dark Knight* is T D K), accents are plain letters, `&` is "and", a hyphenated word fits both ways (*Spider-Man* is S M or S), dotted letters are words (*J.K. Rowling* is J K R), Roman numerals are letters (*Rocky II* is R I) and names with digits are left out. The full rules, with worked examples, are the app's How to play (`apps/web/src/shared/game/HowToPlay.tsx`); the character rules are code in `packages/core/src/names`.

Initle 2.0 ([#135](https://github.com/enrych/initle/issues/135)) replaces the game before it (Crack it, Fake it, Race, hints and packs):

- **Rooms**: 2 to 10 players join with a 4-letter code or a link. The host picks 3 to 10 rounds of 60, 90 or 120 s; each round deals random playable initials, everyone types names at once, and nobody sees another's names until the round ends. Each name scores 1, plus 1 for every player in the round who missed it. A reveal after each round shows who found what, then a leaderboard; a stage screen (TV) shows the game, never the names during a round. A newcomer waits for the next game; a player who drops keeps their seat. The rules are in `packages/core/src/rounds`; the Room Durable Object (`apps/server/src/rooms/room.ts`) checks each entry against the names index and ends a round only at its alarm.
- **Daily** (`/daily`): the same initials for everyone each day, one go of 90 seconds, then the reveal (your names, what didn't count, famous ones you missed) and the share text ("Initle #N · R P · 14 names", N counting from 1 November 2026). The server keeps each player's game (`daily_games`, `daily_finds`), so a reload or another device picks it up; ending it counts the day for the streak, whatever was found. Friends and the global board show the day's counts.
- **Solo** (`/solo`): practice on random initials for 60, 90 or 120 seconds, then the reveal: your names, what didn't count, and famous ones you missed. No streak and nothing kept: the game is a token the server signs (`PROGRESS_SECRET`) and the browser holds.
- **Stage screen** (`/stage/CODE`): a big read-only screen for a TV or laptop while phones act as controllers.

## Architecture

A single Cloudflare Worker serves the React app as static assets and the API (Hono) under `/api`. Each room is a Durable Object that owns the authoritative room state: it runs the pure reducer from `packages/core`, saves after every action, drives timers with alarms, and sends each player only their own view over WebSocket, so what others found never reaches a client early. D1 (SQLite) holds players, friends and the names index; each player's open room invites live in their own invite inbox, a Durable Object that empties as invites are answered or their rooms end. An hourly cron rebuilds the playable initials when a rebuild is asked for, picks the next Dailies, prunes the review queue and queues the streak reminders.

```mermaid
flowchart LR
  B["Browser / PWA<br/>React app"] --> W["Worker<br/>Hono API on /api<br/>static assets"]
  W -->|"WebSocket"| R["Room Durable Object<br/>one per room code"]
  W --> D[("D1<br/>players, friends, names")]
  R --> D
  C["Cron, hourly<br/>streak reminders"] --> Q["Queue"] --> W
```

The design of the app's foundations (players, devices, rooms, the database): [#82](https://github.com/enrych/initle/issues/82). The design of 2.0: [#135](https://github.com/enrych/initle/issues/135).

## Getting started

Requirements: Node 22+, pnpm 10 (pinned in `packageManager`; `corepack enable` picks it up).

```bash
pnpm install
pnpm dev     # first run: writes apps/server/.dev.vars; applies migrations and the names seed to the local D1, then runs the Worker (:8787) and Vite (:5173)
```

Open http://localhost:5173. Vite proxies `/api` and `/parties` to the Worker; on your phone, use your machine's LAN IP with port 5173. In dev the Worker serves no app of its own: `pnpm dev` empties `apps/web/dist` (an old build there would crash against the current API), and a page on :8787 sends you to the same page on :5173.

The Worker needs `PLAYER_TOKEN_SECRET`: it signs every player's token, so without it no request can be told who it is (503). Changing it signs everyone out: each device starts again as a new guest. Features stay off without their secrets: Solo, the Daily, rooms and Google sign-in need `PROGRESS_SECRET` (it signs a Solo game, the receipts a reveal's reports carry, and a sign-in's cookies; sign-in also needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`), push needs `VAPID_PRIVATE_KEY`, and feedback needs `FEEDBACK_TO` (it is only emailed, never stored). Both signing secrets are any long random string, set in production with `wrangler secret put`; `pnpm dev` adds a random one for each that `apps/server/.dev.vars` (gitignored) lacks, and never changes one already there. See `apps/server/src/env.d.ts`.

### Tests

```bash
pnpm typecheck   # all packages and the e2e tests
pnpm test        # unit tests: engine and rules (packages/core), Worker with a real local D1 (apps/server), web, import tool
pnpm e2e         # Playwright Test: builds once, starts local Workers, runs every e2e test in parallel
```

`pnpm e2e` is `playwright test` (config: `playwright.config.ts`); install Chromium once with `pnpm exec playwright install chromium`, and have Google Chrome installed for the push subscribe test. It takes the usual Playwright arguments: `pnpm e2e room friends` (files), `pnpm e2e -g "capped"` (titles), `pnpm e2e --project=nosecret` (one Worker configuration; only its Worker starts), `--ui`, `--debug`. Each project is a Worker configuration (default, analytics, nosecret, maintenance, novapid) with a fresh local D1 and its specs in `e2e/<name>/`; shared helpers are in `e2e/support/`. The Workers' calendar is pinned to `TEST_NOW` (`e2e/support/workers.ts`), so a run never crosses midnight. Worker logs are in `e2e/.workers/<name>/worker.log`, and any 5xx in them fails the run. There are no retries: a flaky test fails. Failures keep a trace and screenshots: `pnpm exec playwright show-report`. `E2E_SKIP_BUILD=1` reuses the last build (`pnpm dev` deletes it); `SHOTS=1` attaches review screenshots to the report; `E2E_PORT_BASE` moves every port.

### Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Worker and Vite with a local D1 |
| `pnpm build` | Build the web app |
| `pnpm typecheck` | TypeScript across the workspace |
| `pnpm test` | Unit tests |
| `pnpm e2e` | End-to-end tests (Playwright) against local Workers |

### Database

Schema lives in numbered SQL files in `apps/server/migrations/`. `pnpm dev` and `pnpm test` apply them locally. A new one: `cd apps/server && npx wrangler d1 migrations create initle <name>`. Deploys apply migrations before the new Worker serves, so each one must also work with the Worker it replaces (add first, drop in a later deploy).

Queries are written with Drizzle ORM on the TypeScript schema in `packages/db/src/schema.ts` (the Worker and the import tool share it). It mirrors the migrations: a migration changes it in the same PR, and `apps/server/test/drizzle-schema.test.ts` fails when the two differ. STRICT and the triggers live in the migrations only. Migrations stay hand-written: drizzle-kit changes a SQLite column by rebuilding its table, which would drop STRICT and the table's triggers.

The names data (`entity_classes`, `entities`, `entity_aliases`, `initials`; migration `0030_entities.sql`) is filled in production by the yearly import (`tools/import`), which writes the rows of source `wikidata`; the review tool writes `manual` rows and `deleted_at`. Game reads go through the view `live_entity_aliases`, the one definition of an alias that counts (neither it nor its entity removed). Local dev and the e2e Workers load a small seed of real entities instead, `apps/server/seeds/names.sql` (the best-known entities of each Wikidata class, picked from a build by `pnpm --filter @initle/import run names seed <batch>`; see tools/import/README.md, "Names index"); it is never applied to production.

Answers are checked by `apps/server/src/names/`, the only reader of the index. `checkEntry` accepts a name typed right, however obscure; a correction is offered only for a near-certain misspelling of a well-known name. Three tables are the owner's, edited in the D1 console, and the import never writes them:

- `name_settings` is one row. `well_known_fame` is the fame (English Wikipedia views a year) from which a name is well known: `UPDATE name_settings SET well_known_fame = 200000`. Only well-known names are offered as corrections or listed as famous names missed.
- `name_rulings` overrides the index for one spelling under one set of initials. Allow a spelling the index lacks, as a name it has: `INSERT INTO name_rulings (initials, match_key, ruling, name_id) VALUES ('TS', 'tswift', 'allow', <names.id>)`. Deny one it has: `INSERT INTO name_rulings (initials, match_key, ruling) VALUES ('GR', 'goldenretriever', 'deny')`. `match_key` is the text in lowercase letters only. A name the index lacks altogether needs its `names` row first (its Wikidata item's number, display name and fame).
- `entry_reviews` is the queue that feeds the rulings: entries that were corrected or not counted, and the reveal's reports, counted per kind, initials and text, with no player. The commonest first: `SELECT * FROM entry_reviews WHERE kind = 'not_counted' ORDER BY count DESC LIMIT 100`. An entry with a ruling is no longer queued; delete its old rows when you rule. The hourly job removes entries typed once and not for 30 days (`REVIEW_ONE_OFF_DAYS`), a few hundred a run; entries typed again and every report stay.

The import writes `name_spellings.fame`, a copy of the name's fame that the server's indexes read; nothing else keeps the two equal.

Which initials are served is derived, not edited: `playable_initials` holds the initials, of any length, that at least `name_settings.min_well_known` well-known names fit. It is rebuilt from the index only when a rebuild is asked for, by `name_settings.playable_rebuilt_at` being NULL: on a new database, when the import finishes (it ends with `UPDATE name_settings SET playable_rebuilt_at = NULL`), and when a setting changes, so `UPDATE name_settings SET well_known_fame = 200000, min_well_known = 20` takes effect at the next hourly run. The same job keeps the Daily's initials picked a few dates ahead in `dailies`: initials unused in the last year at random, and never the same within a year while more than a year's worth are playable. A game's draw (rooms, Solo) never takes a Daily's initials from the earliest date a player is on (yesterday, UTC) onwards, so no reveal shows a Daily's names before it is played. Until initials are playable, a draw and a Daily pick answer "not ready" instead of failing.

No cron runs locally. `pnpm dev` and the e2e setup build the playable initials from the names seed with `apps/server/scripts/rebuild-playable-initials.ts` (the Worker's own rebuild, on the local D1); the Worker runs with `--test-scheduled`, so `curl "http://localhost:8787/__scheduled?cron=0+*+*+*+*"` runs the hourly job once, which picks the Dailies.

The tables of the game before 2.0 (`puzzles`, `packs`, `daily_results`, `solo_progress`, `job_cursors`) are still in the migrations and in `schema.ts`: they stay for one release after 2.0, so a rollback to the game before it still runs, and are dropped in the next ([#156](https://github.com/enrych/initle/issues/156)). No code reads or writes them. Deleting an account still removes its rows in them (foreign keys cascade).

### Browsing the database

`pnpm db:studio` opens Drizzle Studio on the production D1 in your browser (https://local.drizzle.studio). D1 has no wire protocol, so it goes through Cloudflare's HTTP API with an API token:

1. Cloudflare dashboard → My Profile → API Tokens → Create Custom Token, permission **Account · D1 · Read** (Edit only if you mean to change rows).
2. `cp .env.example .env` (gitignored) and fill in `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID` (apps/server/wrangler.jsonc) and `CLOUDFLARE_D1_TOKEN`.
3. `pnpm db:studio` (it reads `.env` itself)

It reads the schema from `packages/db`; migrations stay hand-written SQL.

### Analytics

The production PostHog key (`POSTHOG_KEY` secret) lives only on the production Worker. Every other environment uses its own PostHog project key or none: local dev and CI have none (CI uses a stub), and a future staging environment gets a separate project. Never copy the production key into `.dev.vars` or another environment.

## Project layout

```
apps/
  web/        React 19 + Vite + Tailwind 4 app: phones and the stage screen
    src/features/  one folder per feature (home, daily, solo, room, friends, invites, account, notifications,
                   feedback, privacy, about)
    src/shared/    what several features use, by concern (api, player, storage, time, ui, game, play, routing, ...);
                   play/ is the screen of a timed game, which Solo, the Daily and rooms share
  server/     Cloudflare Worker: Hono API, Room Durable Object, D1 access, cron
    src/           one folder per feature (daily, solo, rooms, names, players, auth, push, reminders, feedback, analytics),
                   platform/ for what they share
    migrations/   D1 schema, applied in order
    seeds/        the names seed for local dev and tests
    test/         Worker tests (Vitest in workerd)
packages/
  core/       Pure TypeScript shared by both: the room's mechanics (src/room), the game of rounds (src/rounds:
              reducer, views, socket protocol), the names rules (src/names), and the HTTP API's contract
              (src/api.ts: headers, error codes, response types)
  db/         The D1 schema in TypeScript and Drizzle ORM, for the Worker and the import tool
tools/
  import/     The names index's import, and the D1 client and chunked apply it is built on (see its README)
e2e/          End-to-end tests (Playwright Test: browsers, WebSocket bots, HTTP); config in playwright.config.ts
```

## How we work

- **Issue first.** Every bug, feature or chore starts as a [GitHub issue](https://github.com/enrych/initle/issues) written as a minimal PRD: problem, requirements checklist, out of scope, notes. Later decisions go in its comments.
- **One issue = one branch**, named `<issue#>-<type>-<slug>` (e.g. `117-docs-readme-rewrite`). Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `perf`, `test`. An issue can ship as several small PRs from that branch.
- **PRs** are titled after the issue, start with `Closes #<n>`, need green CI (typecheck, unit, build, e2e), and are squash-merged: one commit per issue on `main`.
- **Deploys** happen on merge to `main` via Cloudflare Workers Builds: build, apply D1 migrations, then deploy the Worker.

## Privacy

No account needed: a token the server signs for your player identifies you, and sign-in with Google is optional. Initle shows no ads. Details: [initle.enry.ch/privacy](https://initle.enry.ch/privacy).

## License

There is no open-source license. The source is public for transparency, but all rights are reserved: you may read it, not reuse or redistribute it. Bug reports, ideas and pull requests are welcome through [issues](https://github.com/enrych/initle/issues).

© Enrych. All rights reserved.
