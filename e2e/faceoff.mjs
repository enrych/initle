// HTTP + hub-socket test for face-offs: invites, live start, same puzzles for both, scoring, the clock,
// async play and declining. The Worker must run with FACEOFF_TEST_MS=8000 (scripts/e2e.sh passes it).
// Usage: node e2e/faceoff.mjs [baseUrl]
import { randomBytes } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:8787";
const RUN_MS = 8000;
const fail = (msg) => {
  console.error(`FACEOFF E2E FAILED: ${msg}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function player(name) {
  const token = randomBytes(16).toString("hex");
  const call = async (path, method = "GET", body) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-initle-token": token },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { name, token, call };
}

async function hub(p) {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/hub/main`);
  const inbox = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    inbox.push(msg);
    for (const w of [...waiters]) if (w.match(msg)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(msg));
  });
  await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
  const next = (match, what) =>
    new Promise((resolve, reject) => {
      const seen = inbox.find(match);
      if (seen) return resolve(seen);
      waiters.push({ match, resolve });
      setTimeout(() => reject(new Error(`no ${what} on ${p.name}'s hub socket`)), 8000);
    });
  ws.send(JSON.stringify({ type: "hello", token: p.token }));
  await next((m) => m.type === "ready", "ready");
  return { ws, next };
}

const a = player("Ada");
const b = player("Bo");
const c = player("Cy");
for (const p of [a, b, c]) {
  const r = await p.call("/api/me", "POST", { name: p.name, avatar: "🦊" });
  if (r.status !== 200) fail(`creating ${p.name}: ${r.status} ${JSON.stringify(r.body)}`);
  p.id = r.body.id;
}
if ((await a.call("/api/friends", "POST", { code: b.id })).status !== 200) fail("Ada couldn't add Bo");

const bHub = await hub(b);
const aHub = await hub(a);

// Presence: Bo has Initle open.
const friends = await a.call("/api/friends");
const boRow = friends.body.players?.find((p) => p.id === b.id);
if (!boRow?.online) fail(`Bo should show as online: ${JSON.stringify(boRow)}`);

// Only friends can be challenged; only offered lengths are allowed.
if ((await c.call("/api/faceoffs", "POST", { opponent: a.id, packs: ["idioms"], durationMs: RUN_MS })).status !== 400) fail("a stranger could challenge Ada");
if ((await a.call("/api/faceoffs", "POST", { opponent: b.id, packs: ["idioms"], durationMs: 45_000 })).status !== 400) fail("an odd length was allowed");

// Live: Ada challenges, Bo gets the invite and accepts while Ada waits.
const created = await a.call("/api/faceoffs", "POST", { opponent: b.id, packs: ["idioms"], durationMs: RUN_MS });
if (created.status !== 200) fail(`create: ${created.status} ${JSON.stringify(created.body)}`);
const id = created.body.faceoff.id;
const invite = await bHub.next((m) => m.type === "invite" && m.faceoff.id === id, "invite");
if (invite.faceoff.challenger.id !== a.id) fail("invite names the wrong challenger");
if ((await c.call(`/api/faceoffs/${id}`)).status !== 404) fail("a stranger can see the face-off");

const played = await b.call(`/api/faceoffs/${id}/play`, "POST");
if (!played.body.live) fail(`accepting while Ada waits should start live: ${JSON.stringify(played.body)}`);
const live = await aHub.next((m) => m.type === "live" && m.id === id, "live start");
if (live.startAt !== played.body.startAt) fail("players got different start times");
if ((await a.call(`/api/faceoffs/${id}/play`, "POST")).body.startAt !== live.startAt) fail("Ada's run doesn't start with Bo's");

// Too early.
const early = await b.call(`/api/faceoffs/${id}/guess`, "POST", { index: 0, guess: "anything" });
if (early.status !== 400) fail(`a guess before the countdown counted: ${early.status}`);
await sleep(Math.max(0, live.startAt - Date.now()) + 100);

// Same puzzles: Ada skips puzzle 0 and learns the answer; Bo solves puzzle 0 with it.
const [pa, pb] = await Promise.all([a.call(`/api/faceoffs/${id}`), b.call(`/api/faceoffs/${id}`)]);
if (JSON.stringify(pa.body.puzzle.board) !== JSON.stringify(pb.body.puzzle.board)) fail("players see different first puzzles");
const skipped = await a.call(`/api/faceoffs/${id}/guess`, "POST", { index: 0, skip: true });
if (!skipped.body.ended?.answer || skipped.body.ended.solved) fail(`skip: ${JSON.stringify(skipped.body)}`);
if (skipped.body.puzzle.index !== 1) fail("skip didn't move on");
const solved = await b.call(`/api/faceoffs/${id}/guess`, "POST", { index: 0, guess: skipped.body.ended.answer });
if (!solved.body.ended?.solved || solved.body.run.solved !== 1 || solved.body.ended.points !== 500) fail(`solve: ${JSON.stringify(solved.body)}`);
const score = await aHub.next((m) => m.type === "score" && m.id === id && m.player === b.id, "live score");
if (score.solved !== 1) fail("live score is wrong");
// A stale tab re-sending puzzle 0 doesn't score twice.
const again = await b.call(`/api/faceoffs/${id}/guess`, "POST", { index: 0, guess: skipped.body.ended.answer });
if (again.body.run.solved !== 1 || again.body.puzzle.index !== 1) fail(`stale guess scored: ${JSON.stringify(again.body)}`);

// Time's up.
await sleep(Math.max(0, live.startAt + RUN_MS + 2200 - Date.now()));
if ((await b.call(`/api/faceoffs/${id}/guess`, "POST", { index: 1, guess: "late" })).status !== 409) fail("a late guess counted");
const done = await a.call(`/api/faceoffs/${id}`);
if (done.body.faceoff.status !== "done" || done.body.faceoff.winner !== b.id) fail(`result: ${JSON.stringify(done.body.faceoff)}`);
await bHub.next((m) => m.type === "done" && m.id === id, "done");

// Async: Ada stops waiting, so Bo plays alone later.
const later = (await a.call("/api/faceoffs", "POST", { opponent: b.id, packs: ["movies"], durationMs: RUN_MS })).body.faceoff.id;
await a.call(`/api/faceoffs/${later}/wait`, "POST", { waiting: false });
const solo = await b.call(`/api/faceoffs/${later}/play`, "POST");
if (solo.body.live) fail("Bo's late accept started a live race");
const list = await a.call("/api/faceoffs");
const row = list.body.faceoffs.find((f) => f.id === later);
if (!row || !row.runs[b.id] || row.runs[a.id]) fail(`async list: ${JSON.stringify(row)}`);

// Declining tells the challenger.
const third = (await a.call("/api/faceoffs", "POST", { opponent: b.id, packs: ["idioms"], durationMs: RUN_MS })).body.faceoff.id;
if ((await a.call(`/api/faceoffs/${third}/decline`, "POST")).status !== 403) fail("the challenger could decline");
await b.call(`/api/faceoffs/${third}/decline`, "POST");
await aHub.next((m) => m.type === "declined" && m.id === third, "declined");
if ((await b.call(`/api/faceoffs/${third}/play`, "POST")).status !== 400) fail("a declined face-off could be played");

aHub.ws.close();
bHub.ws.close();
console.log("FACEOFF E2E OK");
