<p align="center">
  <a href="https://initle.enry.ch"><img src="apps/web/public/og.png" alt="Initle" width="600"></a>
</p>

<h3 align="center">Crack movies, songs and sayings from just their first letters. Solo, daily, or against your friends.</h3>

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

Every puzzle is a phrase you already know (an idiom, a film, a song, a quote), shown only as its first letters. The longer you wait, the more is revealed; solve early to score more.

- **Daily** (`/daily`): one puzzle a day, the same for everyone, five guesses. Share an emoji grid, keep a streak, compare with friends.
- **Solo** (`/solo`): endless puzzles from the packs you choose.
- **Rooms**: 2 to 10 players join with a 4-letter code or a link.
  - **Classic** mixes two round types. **Crack it**: race to guess while hints appear; correct words lock in green. **Fake it**: everyone writes a believable fake that fits the letters, then votes for the real one.
  - **Race**: everyone gets the same puzzles against one clock; most solved wins.
- **Stage screen** (`/stage/CODE`): a big read-only board for a TV or laptop while phones act as controllers.

## Architecture

A single Cloudflare Worker serves the React app as static assets and the API (Hono) under `/api`. Each room is a Durable Object that owns the authoritative game state: it runs the pure reducer from `packages/core`, saves after every action, drives timers with alarms, and sends each player only their own view over WebSocket, so answers never reach the client early. D1 (SQLite) holds players, friends, Daily results and the puzzle catalogue. A daily cron picks upcoming Dailies.

```mermaid
flowchart LR
  B["Browser / PWA<br/>React app"] --> W["Worker<br/>Hono API on /api<br/>static assets"]
  W -->|"WebSocket"| R["Room Durable Object<br/>one per room code"]
  W --> D[("D1<br/>players, results, puzzles")]
  R --> D
  C["Cron, 18:00 UTC<br/>picks Dailies"] --> D
```

Full design, request flows, schema and decisions: [#82](https://github.com/enrych/initle/issues/82).

## Getting started

Requirements: Node 22+, pnpm 10 (pinned in `packageManager`; `corepack enable` picks it up).

```bash
pnpm install
pnpm dev     # applies migrations and the names seed to the local D1, then runs the Worker (:8787) and Vite (:5173)
```

Open http://localhost:5173. Vite proxies `/api` and `/parties` to the Worker; on your phone, use your machine's LAN IP with port 5173.

Daily and Solo need a signing key locally. Create `apps/server/.dev.vars` (git-ignored):

```
PROGRESS_SECRET=<any long random string, e.g. openssl rand -hex 32>
```

Optional features stay off without their secrets: Google sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), push (`VAPID_PRIVATE_KEY`) and feedback emails (`FEEDBACK_TO`; feedback is still stored). See `apps/server/src/env.d.ts`.

### Tests

```bash
pnpm typecheck   # all packages and the e2e tests
pnpm test        # unit tests: engine (packages/core) and Worker with a real local D1 (apps/server)
pnpm e2e         # Playwright Test: builds once, starts local Workers, runs every e2e test in parallel
```

`pnpm e2e` is `playwright test` (config: `playwright.config.ts`); install Chromium once with `pnpm exec playwright install chromium`, and have Google Chrome installed for the push subscribe test. It takes the usual Playwright arguments: `pnpm e2e party friends` (files), `pnpm e2e -g "capped"` (titles), `pnpm e2e --project=nosecret` (one Worker configuration; only its Worker starts), `--ui`, `--debug`. Each project is a Worker configuration (default, analytics, nosecret, maintenance, novapid) with a fresh local D1 and its specs in `e2e/<name>/`; shared helpers are in `e2e/support/`. The Workers' calendar is pinned to `TEST_NOW` (`e2e/support/workers.ts`), so a run never crosses midnight. Worker logs are in `e2e/.workers/<name>/worker.log`, and any 5xx in them fails the run. There are no retries: a flaky test fails. Failures keep a trace and screenshots: `pnpm exec playwright show-report`. `E2E_SKIP_BUILD=1` reuses the last build; `SHOTS=1` attaches review screenshots to the report; `E2E_PORT_BASE` moves every port.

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

Puzzles are edited in the D1 console. A puzzle's optional `about` is the "About this" blurb shown under the answer once the puzzle ends (never before): a line or two in our own words, at most 200 characters (the database refuses longer). Never paste text from Wikipedia or elsewhere, which needs attribution. Leave it NULL rather than empty: a puzzle without one shows nothing.

Solo, rooms and the Daily draw only a pack's titles at its bar: `popularity >= packs.min_popularity` (#144). Moving the bar is one edit (`UPDATE packs SET min_popularity = … WHERE id = …`); lowering it far writes a row per title newly in. Leave `seq` and `initials` out of an insert: the database numbers the titles at the bar, and the scheduled job computes initials (within the hour).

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
  web/        React 19 + Vite + Tailwind 4 app: phones, stage screen, Daily, Solo
    src/features/  one folder per feature (home, daily, solo, room, friends, invites, account, notifications, privacy)
    src/shared/    what several features use, by concern (api, player, storage, time, ui, game, routing, ...)
  server/     Cloudflare Worker: Hono API, Room Durable Object, D1 access, cron
    src/           one folder per feature (daily, solo, rooms, players, auth, push, reminders, catalogue,
                   analytics), platform/ for what they share
    migrations/   D1 schema, applied in order
    test/         Worker tests (Vitest in workerd)
packages/
  core/       Pure TypeScript game engine shared by both: reducer, views, matching, protocol, and the HTTP API's
              contract (src/api.ts: headers, error codes, response types)
  db/         The D1 schema in TypeScript and Drizzle ORM, for the Worker and the import tool
tools/
  import/     Wikidata → puzzles import tool: fetch, build, review, publish (see its README)
e2e/          End-to-end tests (Playwright Test: browsers, WebSocket bots, HTTP); config in playwright.config.ts
```

## How we work

- **Issue first.** Every bug, feature or chore starts as a [GitHub issue](https://github.com/enrych/initle/issues) written as a minimal PRD: problem, requirements checklist, out of scope, notes. Later decisions go in its comments.
- **One issue = one branch**, named `<issue#>-<type>-<slug>` (e.g. `117-docs-readme-rewrite`). Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `perf`, `test`. An issue can ship as several small PRs from that branch.
- **PRs** are titled after the issue, start with `Closes #<n>`, need green CI (typecheck, unit, build, e2e), and are squash-merged: one commit per issue on `main`.
- **Deploys** happen on merge to `main` via Cloudflare Workers Builds: build, apply D1 migrations, then deploy the Worker.

## Privacy

No account needed: a random device token identifies you, and sign-in with Google is optional. Initle shows no ads. Details: [initle.enry.ch/privacy](https://initle.enry.ch/privacy).

## License

There is no open-source license. The source is public for transparency, but all rights are reserved: you may read it, not reuse or redistribute it. Bug reports, ideas and pull requests are welcome through [issues](https://github.com/enrych/initle/issues).

© Enrych. All rights reserved.
