# Play with friends Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace async face-offs with live rooms started from the friends list. Invitees get web push notifications. Race (same endless puzzles, one clock) becomes a room mode, and the Hub is removed.

**Architecture:** Race and invites live in the existing pure reducer (`packages/core/src/reducer.ts`), run by the `Room` Durable Object. Invites are records in D1 (for the invitee's inbox) mirrored into room state (for the lobby). Delivery goes through Web Push, sent from the Worker with WebCrypto. The encryption is pure and lives in core so vitest covers it. Presence becomes `players.last_seen`.

**Tech Stack:** TypeScript, Cloudflare Workers + Durable Objects (partyserver) + D1, React 19 + Vite + Tailwind 4, zod, vitest, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-14-play-with-friends-design.md`

## Global Constraints

- pnpm (`npx -y pnpm@10.28.0 …`), never npm for the workspace.
- Commit messages carry no `Co-Authored-By` or `Claude-Session` trailer.
- Never write to production (D1, secrets, deploys) without the owner's explicit approval. Merging to `main` deploys.
- The VAPID private key is a Worker secret the owner sets in the Cloudflare dashboard. It is never committed, printed or logged.
- Push sending uses WebCrypto only (no Node-only libraries). VAPID JWT is ES256; payload encryption is RFC 8291 `aes128gcm`.
- Answers never reach a browser before they're earned. `toView` must not leak another player's puzzle state or any unsolved answer.
- Race durations: 60 000 / 120 000 / 180 000 ms; default 120 000. Invite lifetime `INVITE_TTL_MS = 300_000`. Max 10 players per room, counting players plus open invites.
- Notification copy: invite title "`<Name>` invited you to play Initle"; body "Race · 2 min · `<packs>`" or "Party game · `<n>` rounds"; joined push "`<Name>` is in! Join now".
- Schema SQL is run by `db.ts` on cold start (until #26). New statements must be idempotent, and SQL comments must not contain `;`.

## Review Focus

1. **Expired push subscription** (push service answers 404/410). The subscription row is deleted, and the invite API still answers 200. Test in Task 6.
2. **Invite opened after its room was wiped** (6 h idle). The invite screen says the room is gone and offers Home; it never creates a blank room or joins one. Test in Task 9 (e2e) and Task 6 (`GET /api/invites` filters it).
3. **Same account on two devices.** The second join takes over the seat and the older socket closes with 4001; the room never shows the player twice. Test in Task 3.
4. **Disconnect mid-race, then reconnect** resumes the same run with the remaining time; a player joining mid-race sits out. Test in Task 2.
5. **Race with all packs selected** stores no items in room state (only pack ids + seed), so state stays small. Test in Task 2 (asserts `JSON.stringify(state).length` stays under 20 kB with every pack).

---

### Task 1: Race rules module in core

**Files:**
- Create: `packages/core/src/race.ts`
- Modify: `packages/core/src/faceoff.ts` (keeps its exports until Task 7, `faceoffItem`/`faceoffPoints` delegating to race.ts, so server and web keep compiling), `packages/core/src/index.ts`, `packages/core/src/client.ts` (add race exports)
- Delete in Task 7: `packages/core/src/faceoff.ts`, `packages/core/test/faceoff.test.ts`
- Test: `packages/core/test/race.test.ts`

**Interfaces:**
- Produces:
  - `RACE = { DURATIONS: readonly number[] (60_000,120_000,180_000), DEFAULT_MS: 120_000, GRACE_MS: 2_000 }`
  - `racePoints(stage: number): number`, the same as `CONFIG.STAGE_POINTS[stage] ?? 100`
  - `racePool(packs: PackId[], family: boolean): readonly Item[]`, sorted by id, memoised per `packs.join(",")+family`, family-filtered with `containsBlocked`
  - `raceItem(pool: readonly Item[], seed: number, index: number): Item`, today's `faceoffItem` algorithm, without re-sorting (the pool is already sorted)
  - `type RaceScore = { id: string; solved: number; points: number }`
  - `raceRanking(scores: RaceScore[]): (RaceScore & { rank: number })[]`, ordered by solved then points; equal on both share a rank

- [ ] **Step 1: Write failing tests** in `race.test.ts`: move the four `faceoffItem` cases from `faceoff.test.ts` to `raceItem`, using `racePool(["idioms"], false)` as the pool. Add:
  - `racePool` returns the same array instance for the same args (memoised);
  - with `family: true`, no item for which `containsBlocked(text)` holds;
  - `raceRanking([{id:"a",solved:3,points:1200},{id:"b",solved:3,points:1200},{id:"c",solved:4,points:900}])` → ranks c=1, a=2, b=2.
- [ ] **Step 2: Run** `npx -y pnpm@10.28.0 --filter @initle/core exec vitest run test/race.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `race.ts`;** point `faceoff.ts` at it. `client.ts` exports `RACE`, `racePoints`, `raceRanking` and the types, but not `racePool`/`raceItem`, which would pull the decks into the browser.
- [ ] **Step 4: Run** `--filter @initle/core test` and `npx -y pnpm@10.28.0 typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Core: race rules (pool, sequence, ranking)"`

### Task 2: Race mode in the reducer and view

**Files:**
- Modify: `packages/core/src/types.ts`, `packages/core/src/reducer.ts`, `packages/core/src/view.ts`, `packages/core/src/protocol.ts`, `packages/core/src/config.ts`
- Test: `packages/core/test/race-reducer.test.ts` (reuse the `Sim`/`lobby` harness from `reducer.test.ts`: move it to `test/harness.ts` and import it in both)

**Interfaces:**
- Consumes: Task 1's `RACE`, `racePool`, `raceItem`, `racePoints`, `raceRanking`.
- Produces:
  - `Settings.mode: "party" | "race"` (default `"party"`), `Settings.raceMs: number` (default `RACE.DEFAULT_MS`). Old saved rooms gain them through the defaults merge in `room.ts`.
  - `Phase` gains `"race"`.
  - `Room.race: null | { packs: PackId[]; seed: number; endsAt: number; runs: Record<string, RaceRun> }`, where `RaceRun = { idx: number; stage: number; locked: number[]; solved: number; points: number; guesses: number; last: { answer: string; solved: boolean; points: number } | null }`.
  - Action `{ type: "race"; playerId: string; index: number; guess?: string; reveal?: boolean; skip?: boolean }`.
  - `settings` action gains `mode?` and `raceMs?`, plus server-only `allowRaceMs?: number` (a test duration the Room may allow).
  - `ClientMessage` gains `{ type: "race", index: int ≥0, guess?: string ≤ GUESS_MAX, reveal?: boolean, skip?: boolean }`. The `settings` schema gains `mode` and `raceMs`.
  - `View.race: null | { endsAt: number; sittingOut: boolean; puzzle: { index: number; pack: string; wordCount: number; board: BoardTile[]; stage: number; hint: string | null } | null; last: RaceRun["last"]; scores: (RaceScore & { rank: number })[] }`.
- Rules (from the spec):
  - `start` in race mode: needs ≥2 connected players, takes `seed` from the action, ignores `items`, and goes to `intro` (`CONFIG.INTRO_MS`).
  - Intro deadline → `race`: `endsAt = at + raceMs`; one run per connected player; players joining later sit out.
  - `race` action: rejected outside phase `race`, from sitting-out players, or after `endsAt + GRACE_MS`. It's a no-op if `index !== run.idx`, which covers stale taps.
    - Rate-limited through `guessTimes`.
    - Guess: `evaluateGuess`. Solved → `points = racePoints(stage)`, then next puzzle. Wrong at the last stage, or skip → `last = {answer, solved:false, points:0}`, then next puzzle. Reveal → `stage + 1`.
  - Deadline `endsAt` → `final`: `Player.score = run.points`; standings come from `raceRanking`.
  - Allowed host actions in race: `pause`/`resume` (pause shifts `endsAt` by the paused time), `end`, `kick`, `react`, `host`. Rejected with `BAD_PHASE`: `next`, `skip`, and `settings` while in intro/race.
  - `leave` in race doesn't auto-pause.
  - `again` → lobby, `race = null`.
  - `settings` with `raceMs` not in `RACE.DURATIONS` and not equal to `allowRaceMs` → ignored.

- [ ] **Step 1: Write failing tests** in `race-reducer.test.ts`:
  - `"everyone gets the same puzzle sequence"`: two players' `view.race.puzzle.board` match at index 0. After p1 skips, p1 is at index 1 and p2 still at 0.
  - `"solve scores by stage; stale index is ignored"`: solve at stage 0 gives 500 and moves to the next puzzle; resending index 0 changes nothing.
  - `"reveal advances the stage; wrong guess at last stage ends the puzzle with the answer"`.
  - `"time's up ranks by solved then points; equal shares a place"`.
  - `"no auto-pause when everyone leaves; reconnect resumes the run"`: leave p1 and p2, wait 10 s, phase is still `race` with the same `endsAt`; rejoin p1 at the same `idx`.
  - `"a player joining mid-race sits out"`: `view.race.sittingOut === true`, `puzzle === null`, and their `race` action is rejected.
  - `"host pause shifts the clock"`: pause 5 s, resume, `endsAt` grew by 5 000.
  - `"next/skip/settings are refused during a race"`.
  - `"view never contains another player's board or an unsolved answer"`: `JSON.stringify(view)` for p2 doesn't include p1's current item text.
  - `"race state stays small with every pack"`: settings packs = all `BUILT_IN_PACK_IDS`, start, and `JSON.stringify(state).length < 20_000`.
  - `"raceMs outside the list is ignored unless allowRaceMs"`.
- [ ] **Step 2: Run** `… exec vitest run test/race-reducer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** types, reducer branches (`start`, `advance` for `intro`→`race`→`final`, the new `race` case, the guards above, `leave`), the `toView` race block, protocol schemas, and the `initialRoom` defaults.
- [ ] **Step 4: Run** `--filter @initle/core test`. Expected: all PASS, including the existing `reducer.test.ts`.
- [ ] **Step 5: Commit** `"Core: Race mode in rooms"`

### Task 3: Invites and account seats in room state

**Files:**
- Modify: `packages/core/src/types.ts`, `reducer.ts`, `view.ts`
- Test: `packages/core/test/invites.test.ts`

**Interfaces:**
- Produces:
  - `Player.friendId: string | null` (a friend code, or `null` for guests).
  - `Room.ownerFriendId: string | null`.
  - `Room.invites: RoomInvite[]`, where `RoomInvite = { id: string; friendId: string; name: string; avatar: string; at: number; status: "open" | "accepted" | "declined"; inviterFriendId: string }`.
  - `create` action gains `ownerFriendId?: string`. `join` action gains `friendId?: string | null`.
  - Action `{ type: "invite"; inviterToken: string; list: { id: string; friendId: string; name: string; avatar: string }[] }` → `ReduceResult`; the added ids are readable from `state.invites`.
  - Action `{ type: "invite-status"; inviteId: string; status: "accepted" | "declined" }`.
  - `View.invites: { id: string; name: string; avatar: string; status: "open" | "accepted" | "declined" | "expired" }[]`. Accepted invites whose friend holds a seat are omitted. `"expired"` = open and `now - at > INVITE_TTL_MS`.
  - `View.players[].friendId` (so the client can grey out "already here").
  - `INVITE_TTL_MS` in `config.ts`.
- Rules:
  - `join` with a `friendId` already held by a seat under a different token reuses that seat and updates its token. The Room DO's existing "close other sockets for this playerId" then closes the old device.
  - `ownerFriendId` set → `ownerId` is whichever seat joins with that friendId. A creator joining after a friend takes host in the lobby (existing transfer rule).
  - `invite`: the inviter must hold a seat with `inviterToken`, else `UNKNOWN_PLAYER`. Skipped: friendIds already seated or with an open, unexpired invite. Adds only while `order.length + open invites < MAX_PLAYERS`, else stops and sets `error.code = "ROOM_FULL"` if none were added.

- [ ] **Step 1: Write failing tests:**
  - `"second device with the same account takes the seat"`: join p1 with friendId F and tokA, then tokB with friendId F → still one seat, token tokB.
  - `"reserved owner becomes host when they arrive"`: create with ownerFriendId F; Bo joins first and is host; Ada joins with F and becomes host.
  - `"invite adds, skips seated and open duplicates, caps at 10"`.
  - `"invite needs a seated inviter"`.
  - `"invite expires in the view after 5 minutes"`.
  - `"accepted invite leaves the list once the friend is seated"`.
- [ ] **Step 2: Run** `… vitest run test/invites.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the core suite. Expected: PASS.
- [ ] **Step 5: Commit** `"Core: room invites and one seat per account"`

### Task 4: Web push crypto in core

**Files:**
- Create: `packages/core/src/webpush.ts` (exported from `index.ts` only, not `client.ts`)
- Test: `packages/core/test/webpush.test.ts`

**Interfaces:**
- Produces:
  - `encryptPushPayload(plaintext: Uint8Array, sub: { p256dh: string; auth: string }, fixed?: { salt: Uint8Array; serverKeys: CryptoKeyPair }): Promise<Uint8Array>`. Builds the RFC 8291 `aes128gcm` body (header + one record, record size 4096). Keys are base64url.
  - `vapidHeaders(endpoint: string, vapid: { publicKey: string; privateKey: string; subject: string }, now: number): Promise<{ Authorization: string }>`. Header format `vapid t=<jwt>, k=<publicKey>`; JWT claims `aud` = endpoint origin, `exp` = now + 12 h, `sub`. `publicKey` is the base64url 65-byte uncompressed point and `privateKey` the base64url 32-byte `d`, as `npx web-push generate-vapid-keys` prints them.
  - `b64url(bytes)`, `fromB64url(s)`.
- [ ] **Step 1: Write failing tests:**
  - `"matches RFC 8291 Appendix A"`: use the RFC's plaintext, receiver keys, auth secret, salt and sender key pair, and expect the exact body bytes from the RFC.
  - `"VAPID JWT verifies with the public key and has aud/exp/sub"`: verify the ES256 signature with `crypto.subtle.verify`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with `crypto.subtle` only (ECDH P-256, HKDF via HMAC-SHA-256, AES-128-GCM, ECDSA P-256 with the signature in raw r‖s form).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `"Core: web push encryption and VAPID"`

### Task 5: Room Durable Object: race, seats, invites RPC

**Files:**
- Modify: `apps/server/src/room.ts`, `apps/server/src/index.ts` (`createRoom`), `apps/server/src/db.ts` (`recordGame` callers), `apps/server/wrangler.jsonc` (var `RACE_TEST_MS` only in `scripts/e2e.sh`), `apps/server/env.d.ts`
- Test: `apps/server/scripts/smoke.mjs` (extend)

**Interfaces:**
- Consumes: Tasks 2–3 actions and state.
- Produces (Room RPC):
  - `create(code: string, ownerFriendId?: string): Promise<boolean>`
  - `addInvites(inviterToken: string, list: { id; friendId; name; avatar }[]): Promise<{ added: string[]; error?: string }>`
  - `setInviteStatus(inviteId: string, status: "accepted" | "declined"): Promise<{ inviterFriendId: string | null; inviterConnected: boolean }>`
  - `status()` unchanged.
- Behaviour:
  - On `join`, the Room looks up `friendId` from the token with `SELECT player_id FROM player_tokens WHERE token_hash = ?` (sha256 of the token, reusing `sha256` from `social.ts`). On failure it uses `null`.
  - On a `race`-mode `start`, it sends `{ type:"start", seed, items: [] }`.
  - The `settings` action passes `allowRaceMs: Number(env.RACE_TEST_MS) || undefined`.
  - `onGameOver` for race writes `rounds: 0, plan: "race"`.
- [ ] **Step 1: Extend `smoke.mjs`** (failing): create a room and join two sockets. Send settings `{mode:"race", raceMs: 8000}` (the Worker runs with `RACE_TEST_MS=8000`) and start. Assert both views get the same `race.puzzle.board`. A skip from socket A moves only A. After 8 s + grace, phase is `final`.
- [ ] **Step 2: Run** the smoke test against `wrangler dev --var RACE_TEST_MS:8000`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the smoke test, `pnpm typecheck` and the core tests. Expected: PASS.
- [ ] **Step 5: Commit** `"Server: Race and invite plumbing in the Room"`

### Task 6: Push subscriptions, invites API, presence

**Files:**
- Create: `apps/server/migrations/0006_play_with_friends.sql`, `apps/server/src/push.ts`, `apps/server/src/invites.ts`
- Modify: `apps/server/src/db.ts` (add 0006), `apps/server/src/index.ts` (routes; `GET /api/me` writes `last_seen`; `/api/friends` drops `online`), `apps/server/src/auth.ts` (`signOut` deletes this browser's subscription when the client sends `endpoint`), `apps/server/env.d.ts` + `worker-configuration.d.ts` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY?`, `VAPID_SUBJECT`, `PUSH_ALLOW_HTTP?`)
- Test: `e2e/invites.mjs` (HTTP-level, with a local push receiver)

**Interfaces:**
- Consumes: Task 4 (`encryptPushPayload`, `vapidHeaders`) and Task 5 RPCs.
- Produces:
  - Tables `push_subscriptions(endpoint PK, player_id, p256dh, auth, created_at)` and `room_invites(id PK, room, inviter, invitee, created_at, status)`, plus indexes. The same file adds `DROP TABLE IF EXISTS faceoff_runs` / `faceoffs` (Task 7 removes `0005` from `db.ts`).
  - `push.ts`: `sendPush(env, playerId: string, msg: PushMessage, ttlSec: number): Promise<void>`, where `PushMessage = { kind: "invite" | "joined"; room: string; inviteId: string; title: string; body: string }`. It deletes the subscription on 404/410. Endpoints must be `https:` unless `PUSH_ALLOW_HTTP`. A missing `VAPID_PRIVATE_KEY` is a logged no-op.
  - Routes, all requiring a player, invite routes rate-limited by player id:
    - `GET /api/push/key` → `{ key }`
    - `POST /api/push {endpoint, keys:{p256dh, auth}}` → upsert by endpoint to the current player
    - `DELETE /api/push {endpoint}`
    - `POST /api/rooms` accepts optional `{invite: string[]}`: the room is created with `ownerFriendId`, invites are recorded with the creator as inviter, and the response is `{ code, invited: string[] }`
    - `POST /api/rooms/:code/invites {friends: string[]}`, at most 9: friends only; calls `addInvites`, inserts D1 rows, `ctx.waitUntil(sendPush(...))` per invitee with TTL 300
    - `GET /api/invites` → my open, unexpired invites whose room `status().exists`
    - `POST /api/invites/:id/accept` → marks accepted, `setInviteStatus`; if `!inviterConnected`, sends "`<Name>` is in! Join now" to the inviter with TTL 120
    - `POST /api/invites/:id/decline`
  - `GET /api/me` updates `last_seen` when it's more than 60 s old.
- [ ] **Step 1: Write `e2e/invites.mjs`** (failing):
  - It starts an HTTP receiver on :8798 and creates Ada, Bo and Cy as friends.
  - Bo registers a subscription with endpoint `http://localhost:8798/bo` and test keys the script generated, so it can decrypt.
  - Ada `POST /api/rooms {invite:[Bo]}` → the receiver gets one request; decrypting it gives the `invite` payload with the room code.
  - Bo `GET /api/invites` lists it. A stranger can't invite.
  - Bo accepts (Ada not connected) → Ada's subscription receives `joined`.
  - Subscription endpoint `/gone` answers 410 → the row is gone and invite still answers 200.
  - Decline flips status.
- [ ] **Step 2: Run** against `wrangler dev` with the test VAPID keys from `scripts/e2e.sh` (generated per run by the script, never committed) and `PUSH_ALLOW_HTTP:1`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `e2e/invites.mjs`, smoke, and typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `"Server: push subscriptions, invites API, last seen"`

### Task 7: Remove face-offs and the Hub

**Files:**
- Delete: `packages/core/src/faceoff.ts`, `packages/core/test/faceoff.test.ts`, `apps/server/src/faceoff.ts`, `apps/server/src/hub.ts`, `apps/web/src/pages/Faceoff.tsx`, `apps/web/src/lib/faceoff.ts`, `apps/web/src/lib/hub.ts`, `e2e/faceoff.mjs`, `e2e/faceoff-ui.mjs`
- Modify: `apps/server/src/index.ts` (faceoff routes, Hub export, Hub branch in `onBeforeConnect`), `apps/server/src/db.ts` (drop the `0005` import), `apps/server/wrangler.jsonc` (remove the Hub binding; migration `{ "tag": "v3", "deleted_classes": ["Hub"] }`), `apps/web/src/App.tsx` (`/faceoff*` → `<Navigate to="/play" />` with a one-time toast "Face-offs are now live rooms with friends"), `apps/web/src/pages/Home.tsx` (drop the faceoff count), `scripts/e2e.sh`, `README.md`
- Test: `pnpm typecheck`, `scripts/e2e.sh`
- [ ] **Step 1:** Remove the files and references.
- [ ] **Step 2: Run** `npx -y pnpm@10.28.0 typecheck`. Expected: no errors. `grep -rn "faceoff\|Hub" apps packages --include=*.ts*` → only the redirect and the comments in `race.ts`.
- [ ] **Step 3: Run** `wrangler dev` locally and check that `/parties/hub/main` → 404 and `GET /api/faceoffs` → 404.
- [ ] **Step 4: Commit** `"Remove async face-offs and the Hub"`

### Task 8: Service worker push and the web push client

**Files:**
- Modify: `apps/web/public/sw.js`, `apps/web/src/lib/identity.ts` (mirror the token to IndexedDB on every write), `apps/web/src/lib/auth.ts` (sign-out → `disablePush()`)
- Create: `apps/web/src/lib/push.ts`, `apps/web/src/components/NotifyPrompt.tsx`
- Modify: `apps/web/src/components/Account.tsx` (an "Invite notifications" on/off row)

**Interfaces:**
- Produces:
  - `pushState(): "on" | "off" | "needs-install" | "unsupported" | "blocked"`. `"needs-install"` = iOS Safari not standalone.
  - `enablePush(): Promise<boolean>`: permission, `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`, `POST /api/push`.
  - `disablePush(): Promise<void>`: unsubscribe + `DELETE /api/push`.
  - `useNotifyPrompt(): { show: boolean; dismiss(): void }`: shows once until answered, remembered in `localStorage` `initle:notifyAsked`.
  - `onInviteMessage(fn: (m: PushMessage) => void): () => void`, fed by SW `postMessage`.
  - `sw.js`:
    - `push`: `showNotification(title, { body, tag: inviteId, data, actions: kind==="invite" ? [{action:"play",title:"Play"},{action:"decline",title:"Decline"}] : [] })`, then `postMessage` to visible clients.
    - `notificationclick`: `play`/body → focus or open `/r/<room>?invite=<id>`; `decline` → `fetch("/api/invites/<id>/decline", { method:"POST", headers:{ "x-initle-token": <from IndexedDB "initle"/"kv"/"token"> } })`.
    - Bump `CACHE` to `initle-v2`.
- [ ] **Step 1: Write the Playwright check** in `e2e/invites-ui.mjs` (failing; it runs fully in Task 9): with Chromium and `context.grantPermissions(["notifications"])`, `pushState()` is `"on"` after `enablePush()`, and `GET /api/push` saved an endpoint for the player. Chromium's real push service may be unreachable in CI; the e2e asserts only that a subscription is saved, and delivery is tested by the receiver in Task 6.
- [ ] **Step 2: Implement** `push.ts`, the prompt sheet (copy: "Get a buzz when friends invite you to play" · Allow / Not now; iOS not installed: "Add Initle to your Home Screen to get invites" plus the existing install steps), the Account row, and the SW handlers.
- [ ] **Step 3: Run** typecheck and build. Expected: PASS.
- [ ] **Step 4: Commit** `"Web: push notifications for invites"`

### Task 9: Play with friends UI

**Files:**
- Create: `apps/web/src/pages/Play.tsx` (route `/play`), `apps/web/src/components/FriendPicker.tsx`, `apps/web/src/lib/invites.ts`, `apps/web/src/components/InviteNotice.tsx` (replaces `ChallengeInvite.tsx`, which is deleted)
- Modify: `apps/web/src/App.tsx`, `apps/web/src/pages/Home.tsx` ("Play with friends" card + "Invites" strip), `apps/web/src/screens/Lobby.tsx` (Friends section in the invite sheet, invite statuses under players), `apps/web/src/pages/RoomPage.tsx` (`?invite=` → accept after the socket join succeeds; room missing → "This room has ended" + Home), `apps/web/src/pages/Friends.tsx` ("active N ago", sort by `lastSeen`, ⚔️ → `/play?with=<id>`), `apps/web/src/lib/social.ts` (`FriendRow.lastSeen`, drop `online`)
- Test: `e2e/invites-ui.mjs`

**Interfaces:**
- Consumes: Task 6 API, Task 8 `onInviteMessage`/`useNotifyPrompt`.
- Produces:
  - `invites.ts`: `startRoom(friends: string[]) → { code }`, `inviteToRoom(code, friends)`, `myInvites()`, `acceptInvite(id)`, `declineInvite(id)`.
  - `FriendPicker({ exclude: string[], max: number, onConfirm(ids: string[]), confirmLabel })`: rows sorted by `lastSeen` with `lastSeenLabel(ms, now)` → "active now" (<2 min) / "active 12m ago" / "active 3h ago" / "active 2d ago".
- [ ] **Step 1: Write `e2e/invites-ui.mjs`** (failing): two browser contexts, Ada and Bo, already friends.
  - Ada opens `/play`, ticks Bo, taps "Start room" → lobby shows "Bo · Invited".
  - Bo's Home shows the Invites strip → Play → lands in the room. Ada's lobby lists Bo as a player.
  - Ada switches to Race · 1 min (the test uses 8 s via `RACE_TEST_MS`) and starts. Both see the same first board, Bo solves using the answer Ada got by skipping, and both reach a results screen ranking Bo first.
  - Bo opens an invite for a room that was ended and wiped (test helper: an invite id for a never-created code) → "This room has ended".
- [ ] **Step 2: Run** against local wrangler. Expected: FAIL.
- [ ] **Step 3: Implement** the pages and components, following the existing styles (`panel`, `btn3d`, `Button`, `Modal`). In `lastSeenLabel`, hidden players still show their time.
- [ ] **Step 4: Run** `e2e/invites-ui.mjs` and `e2e/friends.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `"Web: play with friends (picker, invites, lobby)"`

### Task 10: Race screens

**Files:**
- Create: `apps/web/src/screens/Race.tsx` (`RaceScreen` during `race`, `RaceResults` in `final` when `settings.mode === "race"`)
- Modify: `apps/web/src/pages/RoomPage.tsx` (phase switch: `race`; header shows time left from `race.endsAt`), `apps/web/src/components/GameSettings.tsx` (Mode: Party game / Race; Race shows packs + 1/2/3 min and hides rounds/types/speed), `apps/web/src/screens/Lobby.tsx` (`SettingsSummary` for race), `apps/web/src/pages/Stage.tsx` (live race scoreboard)
- Test: covered by `e2e/invites-ui.mjs` from Task 9, plus a screenshot pass at 390×844
- [ ] **Step 1:** Port the play UI from the deleted `Faceoff.tsx` (board, guess input, Reveal / Skip ▸, "Cracked! +500" toast, answer flash on skip) into `RaceScreen`, driven by `view.race`. Messages: `{type:"race", index, guess|reveal|skip}`. The live score chips are every player's `scores`.
- [ ] **Step 2:** `RaceResults`: a ranked list (rank, avatar, name, solved, points) and the existing Play again.
- [ ] **Step 3: Run** `e2e/invites-ui.mjs` and `e2e/party.mjs`. Expected: PASS. Then take screenshots of lobby (race), racing and results, and check the layout.
- [ ] **Step 4: Commit** `"Web: Race mode screens"`

### Task 11: Wiring, docs and launch notes

**Files:**
- Modify: `scripts/e2e.sh` (generate throwaway VAPID keys per run, `--var RACE_TEST_MS:8000 --var PUSH_ALLOW_HTTP:1 --var VAPID_PUBLIC_KEY:… --var VAPID_PRIVATE_KEY:…`; run `invites.mjs` and `invites-ui.mjs` instead of the faceoff tests), `.github/workflows/ci.yml` if needed, `apps/server/wrangler.jsonc` (`VAPID_PUBLIC_KEY` and `VAPID_SUBJECT: "https://initle.enry.ch"` as vars once the owner gives the public key), `docs/DECISIONS.md` (new entry; mark the face-offs entry superseded), `README.md`, `apps/web/src/pages/Privacy.tsx` (notifications: what a subscription stores, how to turn it off; date)
- [ ] **Step 1: Run** the full `scripts/e2e.sh` locally (or the same steps by hand on macOS). Expected: every suite prints OK.
- [ ] **Step 2:** Write the PR description, including the owner's launch steps:
  1. run `npx web-push generate-vapid-keys` locally;
  2. add `VAPID_PRIVATE_KEY` as a secret in the Cloudflare dashboard (Workers → initle → Settings → Variables);
  3. send the public key so it goes in `wrangler.jsonc`.
- [ ] **Step 3: Commit** `"Play with friends: tests, docs, privacy"`
