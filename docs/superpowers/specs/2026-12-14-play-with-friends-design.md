# Play with friends: live invites and Race mode

Date: 2026-12-14 · Ticket: #34 · Replaces: `2026-12-06-faceoffs-design.md`

## Intent

Face-offs shipped as 1-on-1 races a friend could also play later. Playing them showed two things:

- Only live is exciting. Playing a friend's run hours later isn't.
- An invite only reached a friend who already had Initle open. The exciting case is the opposite: I'm not playing, a friend challenges me, my phone buzzes, I tap Play.

So a face-off stops being its own thing. It becomes the quick way to start a live room with friends: pick one or more friends from the friends list, a room is created with them invited, and they get a notification. The 1-on-1 timed race becomes **Race**, a game mode any room can pick, for any number of players.

Rooms by code stay as they are: they're how you play with people who aren't on your friends list.

## Goals

- From the friends list, select friends and start a room in two taps. Invited friends get a push notification even when Initle is closed.
- Inside any room, the host (or any player) can invite more friends from their friends list, on top of sharing the code.
- An invite stays open about 5 minutes. Either side can leave the lobby. When an invited friend joins, the inviter gets a push ("Bo is in! Join now") if they're not in the room.
- Race mode: everyone gets the same endless sequence of puzzles against one total clock (1, 2 or 3 minutes); most solved wins, then points. Live scores for everyone.
- Friends list sorted by "recently active" ("active 3m ago"), replacing the live "Online" dot.

## Non-goals

- Playing later / async runs. Removed.
- Mixing Race rounds into a party game. Race is its own mode.
- Native apps. Push goes through the web app and its service worker.
- Email or SMS invites (we store no emails or numbers).
- Matchmaking with strangers.

## Anti-goals (would be a failure even if it works)

- An invite that silently never arrives. If push isn't available on a device, the app must say so and offer the fallback (share the code, see invites on Home).
- Nagging. One permission prompt at a moment that explains itself; no notifications except invites and "your friend is in".
- A room that a player can join only because they were invited. Invites are a convenience; the code still works the same.
- Answers reaching the browser before they're earned (same rule as today).

## Constraints

- Cloudflare Workers + Durable Objects + D1, as today. Rooms remain the `Room` Durable Object; Race lives in the same class and the same pure reducer in `packages/core`.
- Sending push from a Worker: WebCrypto only (VAPID JWT with ES256, payload encryption per RFC 8291 `aes128gcm`). No Node-only libraries.
- iPhone: web push only works when Initle is installed to the home screen (iOS 16.4+), and notification action buttons aren't shown. Android and desktop browsers work from the browser tab.
- Secrets: the VAPID private key is a Worker secret the owner adds in the Cloudflare dashboard. Code never contains it.
- Never write to production without approval. D1 changes are additive except the drops listed under Removal.

## Approaches considered

**How invites reach a friend**

1. **Web Push plus room-held invites (chosen).** Invites are records; delivery is a push notification; the room shows who's invited. Works with the app closed, needs no always-on connection, scales per player.
2. Keep the Hub for in-app delivery and add push for closed apps. Two delivery paths to keep consistent, and the Hub is the first thing that breaks at scale (#23). Rejected.
3. Email/SMS. We don't collect contact details and don't want to. Rejected.

**Where Race lives**

1. **Separate room mode (chosen).** The lobby offers Party game or Race. A party game moves everyone through shared rounds together; Race has each player go at their own pace against one clock. Keeping them apart keeps each simple.
2. Race as a round type inside a party game. Different pacing, scoring and scoreboard in one game for no clear gain. Rejected.

**Presence**

1. **"Active N minutes ago" from `players.last_seen` (chosen).** No live connection, no singleton.
2. Keep the Hub for the live dot only. Rejected: a scaling liability for a status indicator.

## Design

### Flows

**Start from the friends list.** Home shows a "Play with friends" card (replacing "Face-off a friend"). It opens the friends list, sorted by most recently active, each with a checkbox. Selecting one or more and tapping "Start room" creates a room, invites the selected friends and drops you in the lobby. Mode and settings are chosen in the lobby as today; the host can switch to Race there.

**Invite from inside a room.** The lobby's "Invite friends" sheet gets a "Friends" section above the existing share/copy: the same selectable list, minus people already in the room or already invited. Any player in the room can invite their own friends.

**Lobby shows invites.** Under the players list: invited friends with a status: Invited (with time left), Declined, No answer (after 5 minutes), or they simply move into the players list once they join.

**Receiving an invite.**
- Push notification: "Ada invited you to play Initle" / "Race · 2 min · Bollywood Movies" (or "Party game · 8 rounds"). On platforms with action buttons: Play / Decline. Tapping the notification body = Play.
- Play opens `/r/CODE?invite=ID`. The app accepts the invite (see API) and joins the room as usual.
- Decline (button, or "Decline" on the invite screen) marks it declined; the inviter's lobby shows it.
- If the app is open and visible when the push arrives, the page also shows the in-app invite pop-up. A system notification is always shown too: browsers require it (Safari revokes subscriptions after silent pushes).
- Fallback without push: Home shows an "Invites" strip listing open invites, fetched on load.

**Callback to the inviter.** When an invited friend accepts and the inviter has no open socket in that room, the inviter gets a push: "Bo is in! Join now" → opens the room.

**Notification permission.** Ask at the moments it makes sense (opening "Play with friends", adding a friend, inviting), with a short sheet: "Never miss a challenge" · "Turn on notifications and friends can invite you to a game even when Initle is closed. You'll only hear from us when a friend invites you or joins your room." → Turn on (triggers the browser prompt) / Not now. After "Not now" it asks again at most twice more, each at least 7 days after the last (3 times in all); never when notifications are on, blocked or unavailable. When blocked, the account sheet (and the in-app invite pop-up) show per-browser steps to unblock. The lobby marks each invite "Notified ✓" when the Worker pushed it, otherwise "Won't get a buzz" with the share link. On iPhone Safari not installed to the home screen, the sheet instead explains "Add Initle to your Home Screen to get invites" (the PWA install hint already exists). A setting in the account sheet lets players turn invites off/on later.

### Race mode (in the Room reducer)

- `Settings.mode: "party" | "race"` (default `"party"`; old saved rooms read as party). `Settings.raceMs`: one of 60 000 / 120 000 / 180 000 (default 120 000). Race uses the room's selected packs; rounds, round types, speed and timers are hidden in Race.
- Phases: `lobby` → `intro` (the existing 3.5 s intro, `CONFIG.INTRO_MS`) → `race` (deadline = start + raceMs) → `final`.
- At start: seed drawn by the Room (as today). Race state stores only the pack ids and the seed, not the items (packs hold thousands, and state is cloned and saved on every action). Puzzle `i` for everyone is `raceItem(pool, seed, i)` (today's `faceoffItem`, renamed), with the sorted pool built once from `PACKS` and cached in memory per pack set; the family filter applies to the pool.
- Per player run: `{ idx, stage, locked[], solved, points, guesses }`. A player's action `{ type: "race", index, guess? | reveal? | skip? }` only applies if `index === run.idx` (a stale tap returns the current state, as face-offs do today). Correct → points by stage (500…100), next puzzle. Reveal → next stage. Skip, or a wrong guess at the last stage → show the answer to that player only, next puzzle.
- Rate limit: the existing per-player `guessTimes`.
- The view gives each player their own board, hint, and last ended puzzle's answer; and for everyone: each player's solved and points (live scoreboard), time left.
- Time's up: deadline alarm → `final`. Ranking: solved, then points; equal on both = shared place. Final screen lists everyone; "Play again" returns to the lobby as today.
- Joining mid-race: the player sits out this race (sees the live scoreboard) and plays the next. Disconnecting mid-race: the clock keeps running (no auto-pause in Race); reconnecting resumes their run if time remains.
- Grace: guesses arriving up to 2 s after the deadline still count (lag), as today.

### Invites (server)

**D1 table `room_invites`**: `id` (random, PK), `room` (code), `inviter` (friend code), `invitee` (friend code), `created_at`, `status` (`open` | `accepted` | `declined`), index on `(invitee, created_at)`. An invite is "open" for 5 minutes (`INVITE_TTL_MS = 300 000`); expiry is computed, not stored.

**Room state**: `invites: { id, playerId (friend code), name, avatar, at, status, inviterSeat }[]`, for the lobby display. Kept in sync by the Worker through RPC.

**API (Worker)**
- `POST /api/rooms/:code/invites { friends: string[] }` — requires the token; each must be a friend (max 9 per call; skip ones already invited and open). Room RPC `addInvites(inviterToken, list)` verifies the token holds a seat in this room, then records them. Writes D1 rows, sends one push per invitee subscription. Rate limited per player.
- `POST /api/rooms` gains optional `{ invite: string[] }`: create + invite in one call (the "Start room" button). The creator is recorded as inviter once they join; until then the Room accepts the invite list from the Worker on create.
- `GET /api/invites` — my open invites (for the Home strip).
- `POST /api/invites/:id/accept` — marks accepted, Room RPC `inviteAccepted(id)` returns whether the inviter has an open socket; if not, push "X is in! Join now" to the inviter. Then the client joins the room over the socket as today.
- `POST /api/invites/:id/decline` — marks declined, Room RPC updates the lobby.

**Push**
- D1 table `push_subscriptions`: `endpoint` (PK), `player_id`, `p256dh`, `auth`, `created_at`. Index on `player_id`.
- `POST /api/push { endpoint, keys }` saves the browser's subscription for this player; `DELETE /api/push { endpoint }` removes it. A push service answer of 404/410 deletes that subscription.
- `apps/server/src/push.ts`: `sendPush(env, playerId, payload)`: loads the player's subscriptions, signs a VAPID JWT (ES256), encrypts the payload (`aes128gcm`), POSTs to each endpoint with `TTL` = invite lifetime and `Urgency: high`. Sends run in `ctx.waitUntil` so the API answers fast.
- Env: `VAPID_PUBLIC_KEY` (var, also served to the client), `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` = `https://initle.enry.ch`.
- Payload: `{ kind: "invite" | "joined", room, inviteId, title, body }`. No answers, nothing private.

**Service worker (`apps/web/public/sw.js`, which has no push handlers today)**
- `push`: always show a system notification; if a visible Initle window exists, also `postMessage` it so the page shows the in-app pop-up. Notification `tag` = invite id so repeats replace, `actions` Play/Decline where supported.
- `notificationclick`: Play/body → focus an open Initle window and navigate it, or open `/r/CODE?invite=ID`. Decline → `fetch POST /api/invites/:id/decline` with the device token (read from IndexedDB, written by the page; the service worker can't read localStorage).

### Presence

- New: `GET /api/me` (the app calls it on open) writes `players.last_seen`, at most once a minute per player. Today only the Hub writes it, and the Hub goes.
- `/api/friends` already returns `lastSeen`; drop its `online` field (from the Hub). The list sorts by `lastSeen` and shows "active now" (< 2 min), "active 12m ago", "active 3h ago", "active 2d ago".

### Removal

- Face-off routes and code: `apps/server/src/faceoff.ts`, `/api/faceoffs*`, `packages/core/src/faceoff.ts` (keeping `raceItem` and points), web `pages/Faceoff.tsx`, `components/ChallengeInvite.tsx` (its pop-up UI is reused for room invites), `lib/faceoff.ts`, `e2e/faceoff*.mjs`.
- Hub: `apps/server/src/hub.ts`, `web/src/lib/hub.ts`, the `Hub` binding, the Hub branch in `onBeforeConnect`; wrangler migration `v3` with `deleted_classes: ["Hub"]`.
- D1: remove `0005_faceoffs.sql` from `db.ts` and drop both tables with `DROP TABLE IF EXISTS` (the Worker runs every schema file on cold start until #26 lands).
- `/faceoff` and `/faceoff/:id` redirect to the friends list with a one-line note that face-offs are now live rooms.
- `docs/DECISIONS.md`: new entry; README section replaced; Privacy page: notifications and what a subscription stores.

## Decided, as the owner said

- Face-offs become live only; async goes.
- A face-off is a quick way to start a room with one or more friends; more can join after.
- Race is a separate room mode, not a round type.
- Invites open ~5 minutes; inviter gets a push when an invited friend joins.
- The Hub goes; presence becomes "active N minutes ago".

## Calls I made (correct me)

- The host still taps Start, in Party and Race. No auto-start when invitees arrive: a group of 3+ needs someone to say "go".
- Any player in a room can invite their own friends, not only the host.
- Mid-race joiners sit out the current race.
- The permission prompt appears on first use of Play with friends or on adding a friend, behind our own explainer sheet.
- Max 9 invites per call (a room holds 10).

## Settled after the builder review (my calls; correct me)

- **Seat ↔ friend code.** On socket `join`, the Room hashes the token and looks up `player_tokens` in D1 to learn the player's friend code (one read per join; guests without a player have none). The seat stores it. This drives "invitee moved into players", "inviter is in the room" and the picker's "already here".
- **One seat per account.** A friend code holds at most one seat: joining from a second device takes over the seat and closes the older socket, like the one-tab rule today.
- **Host on create + invite.** `POST /api/rooms` with invites records the creator's friend code as owner, so the creator is host even if a friend joins first.
- **Race and existing room actions.** Host pause/resume: yes (the clock stops for everyone). Host end: yes. Host skip/next and mid-race settings or pack changes: no. Reactions and kick: yes. Race needs its own branch in `leave`: no auto-pause when everyone disconnects.
- **Inviting into a busy room.** Allowed mid-game (they join and play from the next round or race). Players plus open invites are capped at 10; the picker greys out the rest.
- **Late or expired invites.** Opening an expired invite still joins the room if it exists and has space (the code works anyway). "X is in" is sent after the invitee's socket join succeeds: the client calls `accept` after joining, not before.
- **Guests.** Play with friends and inviting need a player (as the friends list already does); guests see the share-code path only.
- **Push and identity changes.** `POST /api/push` upserts by endpoint, so the subscription follows whoever is signed in on that browser now. Sign-out and "new guest" delete the browser's subscription; the page re-subscribes for the new player. The page writes the token to IndexedDB on every identity change.
- **Routes.** New matchers for `/api/rooms/:code/invites` and `/api/invites/:id/(accept|decline)`; invite endpoints rate-limited per player id.
- **Smaller.** Race scores go into `Player.score` so standings and the final screen work unchanged. `recordGame` writes `rounds = 0`, `plan = "race"` for Race. "Joined" pushes use a 2-minute TTL. Hidden players still show their last-seen time to friends. `GET /api/invites` leaves out rooms that no longer exist.

## Left to the builder

- Exact copy and visual design of the friends picker, invite statuses and notification text (follow the existing style).
- Whether to implement push encryption by hand or with a WebCrypto-only library, provided it runs on Workers and is tested.
- How e2e tests fake the push service (a local endpoint via an env var, like the Google sign-in mock).
- Migration order relative to #26.

## Testing

- Core unit tests: Race reducer (same sequence for all, scoring, stale index, skip/reveal, deadline + grace, mid-race join, ranking ties), invites in room state.
- Push: unit test the VAPID JWT and `aes128gcm` encryption against RFC 8291's test vector.
- e2e: Ada starts a room inviting Bo → mock push receives Bo's invite → Bo accepts → Ada (not in the room) gets "Bo is in" → both race 8 s (test duration) → results. Decline path. Expired invite shows "No answer". Friends list order by last seen.
