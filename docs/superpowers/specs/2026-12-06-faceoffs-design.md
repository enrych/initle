# Face-offs: challenge a friend to a timed race

**Approved flow (2026-12-06):** see "Flow". Rooms stay as they are: they're for groups and people who aren't friends. Face-offs are an extra 1-on-1 mode for friends.

## Why
Playing with a friend today means create room → share code → wait. A face-off is one tap on a friend, and it works whether they're online now or not.

## Flow
1. Friends list (online first, then most recently seen) → **Challenge** → pick packs + total time (1 / 2 / 3 min).
2. Friend online: they get a pop-up, **Accept** → both start together after a 3-second countdown and see each other's solved count live.
3. Friend offline or no answer: after ~20 s the challenger can **Play now** (friend plays later, with the score to beat) or **Keep waiting**.
4. Same puzzles in the same order for both; endless; one total time; most solved wins. Tie → more points (earlier solves score more) → draw. One result screen + **Rematch**.
5. Offline friend opens Initle later → sees the challenge pop-up / it's on the Face-offs page.

## Goals / non-goals
- Goals: one-tap challenge, live when possible, async otherwise, fair (server-authoritative), works on phones.
- Non-goals: challenging non-friends (rooms cover that), more than 2 players, push notifications, ranked ladders.

## Approaches considered
- **A. Polling only** (clients poll HTTP for invites/scores, "online" = seen in last 30 s). Simple, but laggy and a D1 write every few seconds per open tab.
- **B. One global presence Durable Object ("Hub") + D1 for face-off state. (Chosen.)** Every open Initle tab holds one WebSocket to the Hub; it knows who's online and pushes invites, starts and live scores. Face-off state and guesses go through plain HTTP like Solo, stored in D1. Reuses partyserver, cheap, real time.
- **C. One Durable Object per face-off** holding the match. Cleanest for the live race, but invites/presence still need something like the Hub, so it's more moving parts for no user-visible gain now.

Risk: a single Hub instance handles a few thousand concurrent sockets comfortably; shard by player id later if needed.

## Design
- **Puzzle order:** `faceoffItem(pool, seed, index)` in core: pool sorted by id, shuffled by `mulberry32(seed + cycle)`, endless by cycling. Both players walk the same order.
- **Rules per puzzle:** same as Solo (5 guesses, letters reveal on misses, hint from stage 2). Solve → points `STAGE_POINTS[stage]`, next puzzle. Out of guesses or **Skip** → next puzzle, no points. Previous answer is shown briefly.
- **Clock:** server-owned. A run lasts `duration` from its `started_at`; guesses after `end + 2 s` are refused. Live start = accept time + 3 s for both.
- **Tables:** `faceoffs` (players, packs, duration, seed, status, waiting_until, created_at) and `faceoff_runs` (per player: started_at, puzzle index, stage, locked letters, solved, points, guesses).
- **Live vs async:** the challenger's waiting screen sends a heartbeat (`waiting_until`). Accept while the challenger is waiting → live; otherwise the accepter just plays their run.
- **Done:** when both runs are over; the second finisher's poll marks it done and the Hub tells both. Open face-offs expire after 7 days.
- **Presence:** Hub sockets authenticate with the device token; connecting updates `last_seen`. `/api/friends` adds `online` and `lastSeen`.
- **Pages:** `/faceoff` (friends to challenge + your turn / waiting / results), `/faceoff/:id` (wait → countdown → play → result). Home gets a "Challenge a friend" entry. A global invite pop-up shows on any page.

## Builder's calls (mine)
Durations 1/2/3 min (default 2); invite wait 20 s; countdown 3 s; tie-break by points; expiry 7 days; guesses rate-limited per player, not per IP (two friends on one Wi-Fi). Tests may shorten durations via a dev-only `FACEOFF_TEST_MS` var.
