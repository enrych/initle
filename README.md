# Initle

Crack movies, songs and sayings from just their first letters. Solo, daily, or against your friends.

- **Rooms**: private, with a 4-letter code or link. Two modes: **Race** (same puzzles for everyone, one clock) and **Classic**, whose rounds mix two types:
  - **Crack it**: you get a new hint every 7 to 16s, depending on the speed. Solve earlier for more points; correct words lock in green.
  - **Fake it**: everyone writes a believable fake that fits the letters, then votes for the real one.
- **Stage screen** (`/stage/CODE`): a big read-only view for a TV or laptop, while phones act as controllers.
- **Daily** (`/daily`): one puzzle a day, five guesses, a shareable emoji grid, streaks, and global stats.

Requirements, decisions and change history live in [GitHub issues](https://github.com/enrych/initle/issues) and their PRs: one issue per work item.

## Architecture

```
apps/web        React 19 + Vite + Tailwind 4 single-page app (phones, stage screen, Daily, packs)
apps/server     Cloudflare Worker: REST API + one Durable Object per room (partyserver) + D1
packages/core   Pure TypeScript game engine shared by both: reducer, views, matching, packs, protocol
```

- Each room is a **Durable Object** that owns the authoritative state. It runs the pure `reduce(state, action, now)` from `packages/core`, persists after every change, schedules phase timers as DO alarms, and pushes a per-player `view` over WebSocket. Answers and other players' private text never leave the server.
- **D1** stores players, friends, Daily results and stats and game summaries. All packs ship in code.
- The Worker serves the built SPA as static assets and handles `/api/*` and `/parties/*`.

## Develop

Requirements: Node 22+, pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

`pnpm dev` runs the Worker on `:8787` and Vite on `:5173`; Vite proxies `/api` and `/parties` to the Worker. Open http://localhost:5173 on your machine, and on your phone use your machine's LAN IP with port 5173.

## Test

```bash
pnpm test
```

```bash
pnpm typecheck
```

```bash
pnpm e2e
```

- `pnpm test`: unit tests for the engine (scoring, matching, round flow, privacy of views).
- `pnpm e2e`: builds the app, starts a fresh local Worker, and runs every e2e suite against it in parallel: a WebSocket smoke test (3 bots play a full game), Playwright tests (3 phones + stage screen play through the real UI, friends, accounts, invites, Race) and HTTP suites. It prints each suite's result and time and fails if any suite fails. Needs Playwright with Chromium available (`npm i -g playwright && npx playwright install chromium`). Set `SHOTS=/some/dir` to save screenshots of every screen (one folder per suite).
- One or a few suites while fixing: `scripts/e2e.sh party` or `scripts/e2e.sh invites invites-ui` (suites: `smoke posthog google cheat invites party friends account invites-ui ratelimit nosecret`; `invites-ui` runs as two halves at once, `invites-ui-asks` and `invites-ui-play`). `E2E_SKIP_BUILD=1` reuses the last build.
- The test Worker runs room timers 5× faster (`TEST_TIME_SCALE`, set by `scripts/e2e.sh` only; `E2E_TIME_SCALE=1` for real timing). Production never sets it.
- Every port comes from `E2E_PORT_BASE` (default 8787; see `e2e/ports.mjs`), so two runs can share a machine: `E2E_PORT_BASE=9700 pnpm e2e`.

## Deploy (Cloudflare)

Deploys use Cloudflare's Git integration (Workers Builds): Cloudflare pulls this repo and builds it on every push to the production branch. No API tokens, no GitHub secrets.

One-time setup in the Cloudflare dashboard:

1. **Workers & Pages → Create → Import a repository**, connect GitHub and pick `enrych/initle`.
2. Settings:

   | Field | Value |
   | --- | --- |
   | Project name | `initle` (must match `name` in `apps/server/wrangler.jsonc`) |
   | Production branch | `main` |
   | Build command | `pnpm build` |
   | Deploy command | `cd apps/server && npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
   | Root directory | `/` |

3. **Add the secret `PROGRESS_SECRET`** (Settings → Variables and Secrets; any long random string, e.g. `openssl rand -hex 32`). It signs Daily/Solo progress; without it Daily and Solo guesses fail with "unavailable right now" (503) and the Worker logs why. Locally, put it in `apps/server/.dev.vars`; `scripts/e2e.sh` makes a throwaway one.
4. **Create the database and Deploy.** `npx wrangler d1 create <name> --location apac`, put its name and id in `apps/server/wrangler.jsonc` (`d1_databases`), then Save and Deploy. Turn on read replication in the dashboard (D1 → the database → Settings). The live `*.workers.dev` URL appears on the Worker's page.

Every later push to `main` redeploys.

Schema: the numbered SQL files in `apps/server/migrations/`, applied in order and tracked in the `d1_migrations` table. The deploy command applies new ones before the new Worker serves, so a migration must also work with the Worker it replaces (add first; drop in a later deploy, once nothing reads it). New one: `cd apps/server && npx wrangler d1 migrations create initle <name>`. `pnpm dev`, `pnpm test` and `pnpm e2e` apply them to their local D1 first.

Write endpoints are rate-limited per account by the Workers Rate Limiting binding, never shared by players on one IP; only new accounts are limited per IP, with a budget sized for carrier NAT (the table is `apps/server/src/limits.ts`, the budgets `ratelimits` in `wrangler.jsonc`). Durable Objects with SQLite storage, D1 and static assets all work on the Workers free plan for early traffic.

## Friends and leaderboards

- Players are identified by the random device token already kept in local storage (sent as `x-initle-token`, stored hashed in `devices`). Others see a public 6-character friend code (`players.friend_code`). Inside the database a player is `players.id` (an integer every table links to with a cascading foreign key); `players.account_id` (a UUIDv7) is the private id for rooms, analytics and rate limits. Neither leaves the server.
- `/friends`: today's Daily with friends, friend code and invite link, add by code; Global tab with today's ranking, longest streaks and a "show me on global boards" toggle.
- `/f/:code`: invite link. Opening it adds both players as friends and drops you into the Daily. The Daily share link is your invite link.
- Scores are counted by the server (`daily_results`), one result per player per day, today's puzzle only. Ranking: solved, then fewest guesses, then fastest.
- Signing in (optional): the avatar button in the corner of Home, Daily, Solo and Friends opens the account sheet. "Continue with Google" saves the current player to a Google account, or, for a Google account used before, switches the device to that player. "Sign out" gives the device a fresh guest identity; the player stays saved. A guest also sees "Save your streak" after the Daily.
- Providers share one table, `identities (provider, subject, player_id)`, and one rule (`signInWith` in `apps/server/src/auth.ts`). Adding a provider (email, Apple) = a server module that turns a login into a stable `subject`, plus an entry in `PROVIDERS` and a button in `apps/web/src/components/Account.tsx`. Only an opaque account ID is stored.
- Google is off until configured: create an OAuth client (Web application) in Google Cloud with the redirect URI `https://initle.enry.ch/api/auth/google/callback`, then add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as secrets on the Worker (dashboard → Settings → Variables and Secrets, top section, then Deploy). Locally, put them in `apps/server/.dev.vars`. Code: `apps/server/src/google.ts`. Tests: `e2e/google.mjs` (HTTP, stand-in for Google) and `e2e/account.mjs` (browser).
- Code: `apps/server/src/social.ts`, `apps/server/migrations/0002_social.sql`, `apps/web/src/lib/social.ts`, `apps/web/src/pages/Friends.tsx`. Test: `e2e/friends.mjs`.

## Play with friends

- Home and the lobby have a friend picker: invite friends into a room. Invitees get a push notification (if they turned on "Invite notifications" in the account sheet) or see the invite in-app on Home and in the lobby.
- Race mode: everyone solves the same puzzles for a fixed time; most solved wins.
- Domain: the production host is set once per environment: Worker var `PRODUCTION_HOST` (`apps/server/wrangler.jsonc`) and build variable `VITE_SITE_URL` (`apps/web/.env`, overridable from the build environment). `VAPID_SUBJECT` is a separate contact URI. The custom-domain route in `wrangler.jsonc` still names the host.
- Push needs VAPID keys: set `VAPID_PUBLIC_KEY` in `apps/server/wrangler.jsonc` and `VAPID_PRIVATE_KEY` as a Cloudflare secret. Without them notification options are hidden; invites still work in-app. `VAPID_SUBJECT` is already set.
- Tests: `e2e/invites.mjs` (HTTP/WebSocket), `e2e/invites-ui.mjs` (browser). `scripts/e2e.sh` generates throwaway keys and sets `PUSH_ALLOW_HTTP` and `TEST_TIME_SCALE` for the test Worker only.

## Ads

Ads use Google's H5 Games Ads (Ad Placement API) and are **on**, with publisher `ca-pub-4399872503638784`. Code: `apps/web/src/lib/ads.ts`.

- Where: an interstitial between Solo puzzles only. Rooms, the stage screen and Daily stay ad-free.
- Ad blockers: if Google's script can't load, ad breaks are skipped instantly and the game carries on.
- Initle is the only Enrych site that serves ads. enry.ch keeps just the `google-adsense-account` meta tag and `ads.txt` for site ownership.
- To build without ads, set `VITE_ADSENSE_CLIENT=off`. The local E2E run does this.
- Privacy policy: `/privacy` (`apps/web/src/pages/Privacy.tsx`). EU/UK consent is handled by Google's consent message, set up in AdSense → Privacy & messaging.

## Content

Packs and puzzles live in D1 (`packs`, `puzzles`; schema in `apps/server/migrations/0008_puzzles.sql` and `0014_catalogue_at_scale.sql`). Edit them in the Cloudflare dashboard's D1 console; no deploy needed. Workers read puzzles on demand by indexed queries and cache only the packs list, the Daily and single puzzles, for 5 minutes: a change shows within that (`apps/server/src/content.ts`).

- New puzzle: `INSERT INTO puzzles (id, pack_id, answer, hint, aliases) VALUES ('idioms-241', 'idioms', 'Piece of cake', 'Very easy', '[]')`. The id is `<pack>-<next number>`; `aliases` is a JSON list of other accepted answers. Leave out `seq` (the puzzle's number in its pack, given on insert) and `packs.puzzle_count` (kept by triggers).
- The database refuses: changing an id or pack; changing the answer or date of a Daily of today, tomorrow (UTC) or before, or deleting it, or changing its aliases (found words are replayed from the guesses; its hint and `about` stay editable); a `daily_date` in the past or already taken; an answer of one word; `INSERT OR REPLACE` / `REPLACE` (edit rows with `UPDATE`).
- Later Dailies (2+ days out) can still be swapped: set their `daily_date` to NULL, or edit or delete them.
- Deleting a puzzle that was never a Daily frees its id, and nothing stops a later insert from reusing it; a Solo game in progress on the old puzzle would then continue on the new one. Give new puzzles the next unused number.
- Puzzles are checked when written (the database's checks; the import pipeline, #104, also checks that a hint doesn't give an answer word away and that no answer repeats in its pack). A puzzle that still fails the checks when read (say, a console edit gave a word away) is skipped by Solo, rooms and new Dailies, with an error in the logs. A Daily already scheduled is always served.
- Solo keeps each player's place per pack on the server (`solo_progress`): a shuffled order per player, no repeats until the chosen packs are played through, new puzzles join the end of the current round.
- The Daily: a scheduled job (daily at 18:00 UTC) gives today and the next 2 dates a random unused puzzle (`daily_date`). To choose one yourself, set `daily_date` on it for a future date before the job does. Fewer than 60 unused puzzles left: the job warns in the logs. None left: an error is logged and each new date repeats the Daily of a year before.

## License

All rights reserved © the Initle authors.
