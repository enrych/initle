// API and room smoke tests: health, packs, Daily/Solo basics, and bots (plain WebSockets) playing a full Classic game,
// taking seats, and racing.
import { TIME_SCALE } from "../playwright.config";
import { assert, createPlayer, fetch, sleep, test, WebSocket } from "./fixtures";

type Bot = { name: string; ws: WebSocket; view: any; events: any[]; errors: any[]; send: (msg: object) => void; ready: Promise<unknown> };

function bots(baseURL: string) {
  const api = async (path: string, init?: RequestInit) => {
    const res = await fetch(baseURL + path, { headers: { "content-type": "application/json" }, ...init });
    return { status: res.status, body: await res.json() };
  };
  const bot = (code: string, name: string): Bot => {
    const ws = new WebSocket(`${baseURL.replace(/^http/, "ws")}/parties/room/${code}`);
    const b: Bot = { name, ws, view: null, events: [], errors: [], send: (msg) => ws.send(JSON.stringify(msg)), ready: new Promise((r) => ws.addEventListener("open", r)) };
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "view") b.view = m.view;
      if (m.type === "event") b.events.push(m.event);
      if (m.type === "error") b.errors.push(m);
    });
    return b;
  };
  return { api, bot };
}

async function until(fn: () => unknown, ms = 15000, label = "condition") {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(50);
  }
  throw new Error("timeout waiting for " + label);
}

test("API: health, packs, Daily, Solo, room codes", async ({ baseURL }) => {
  const { api } = bots(baseURL!);
  const health = await api("/api/health");
  assert(health.body.ok, "health");

  const packs = await api("/api/packs");
  assert(packs.body.packs.length >= 6, "built-in packs");

  // Custom packs are gone: no way to make one, and pack ids are built-in only.
  const custom = await api("/api/packs", { method: "POST", body: JSON.stringify({ name: "Office", lines: ["a b", "c d", "e f", "g h", "i j"] }) });
  assert(custom.status === 404, "creating a custom pack should be gone, got " + custom.status);
  const soloCustom = await api("/api/solo/next", { method: "POST", body: JSON.stringify({ packs: ["c_abcdef12"] }) });
  assert(soloCustom.status === 400, "solo accepted a custom pack id: " + soloCustom.status);

  const daily = await api("/api/daily");
  assert(daily.body.board.length > 0, "daily board");
  const dg = await api("/api/daily/guess", { method: "POST", body: JSON.stringify({ day: daily.body.day, guess: "zzz", progress: null }) });
  assert(dg.body.stage === 1 && dg.body.done === false, "daily wrong guess advances");

  // Solo: next puzzle, a wrong guess advances the stage, give up reveals the answer.
  const solo = await api("/api/solo/next", { method: "POST", body: JSON.stringify({ packs: ["idioms"] }) });
  assert(solo.status === 200 && solo.body.id.startsWith("idioms-") && !("answer" in solo.body), "solo next " + JSON.stringify(solo.body));
  const sg = await api("/api/solo/guess", { method: "POST", body: JSON.stringify({ id: solo.body.id, guess: "zzz qqq", progress: null }) });
  assert(sg.body.stage === 1 && sg.body.done === false && !sg.body.answer, "solo guess");
  const gu = await api("/api/solo/giveup", { method: "POST", body: JSON.stringify({ id: solo.body.id, progress: null }) });
  assert(typeof gu.body.answer === "string" && gu.body.answer.length > 0, "solo give up");

  const { body: room } = await api("/api/rooms", { method: "POST" });
  assert(/^[A-Z]{4,5}$/.test(room.code), "room code");
  const status = await api(`/api/rooms/${room.code}`);
  assert(status.body.exists, "room exists");
  assert(!(await api(`/api/rooms/BBBB`)).body.exists, "unknown room");
  assert(!(await api(`/api/rooms/BBBBB`)).body.exists, "unknown 5-letter room validates and is not found");
  assert(!(await api(`/api/rooms/BBBBBB`)).body.exists, "6-letter code is not a room");
});

test("3 bots play a full Classic game", async ({ baseURL }) => {
  const { api, bot } = bots(baseURL!);
  const { body: room } = await api("/api/rooms", { method: "POST" });
  const all = ["Ana", "Ben", "Cy"].map((n) => bot(room.code, n));
  await Promise.all(all.map((b) => b.ready));
  for (const [i, b] of all.entries()) {
    b.send({ type: "join", token: `smoke-token-${room.code}-${i}`, name: b.name, avatar: "🦊" });
    await until(() => b.view?.me, 5000, "join " + b.name);
  }
  const [host] = all;
  assert(host.view.hostId === host.view.me, "first joiner is host");

  host.send({ type: "settings", packs: ["c_abcdef12"] });
  await until(() => host.errors.length > 0, 5000, "custom pack id rejected");
  assert(host.errors[0].code === "BAD_MESSAGE" && !host.view.settings.packs.includes("c_abcdef12"), "room accepted a custom pack id");
  host.errors.length = 0;
  host.send({ type: "settings", packs: ["idioms", "movies"], rounds: 5, fake: true });
  await until(() => host.view.settings.packs.join() === "idioms,movies", 5000, "settings");
  host.send({ type: "start" });
  await until(() => host.view.phase === "intro", 5000, "intro");
  console.log("plan:", host.view.round.total, "rounds");

  while (host.view.phase !== "final") {
    const phase = host.view.phase;
    const r = host.view.round;
    if (phase === "write") {
      const initials = r.board.filter((t: any) => t.kind === "word").map((t: any) => t.initial.toLowerCase());
      // An "&" in the answer (Thelma & Louise) must stay "&" or "and" in a fake.
      all.forEach((b, i) => b.send({ type: "fake", text: initials.map((c: string) => (c === "&" ? "and" : `${c}${"xyz"[i]}${b.name.toLowerCase()}`)).join(" ") }));
      await until(() => host.view.phase !== "write", 5000, "write ends early");
      continue;
    }
    if (phase === "vote") {
      for (const b of all) {
        // The host's view says vote; this bot's own view may not have arrived yet (each socket gets its own broadcast).
        await until(() => b.view.phase === "vote" && b.view.round?.index === r.index && b.view.round.options, 5000, "vote view " + b.name);
        const opt = b.view.round.options.find((o: any) => !o.mine);
        b.send({ type: "vote", option: opt.id });
      }
      await until(() => host.view.phase !== "vote", 5000, "vote ends early");
      continue;
    }
    if (phase === "play") {
      // Bots don't know the answer, and stages would time out: the host skips the round.
      host.send({ type: "skip" });
      await until(() => host.view.phase === "reveal", 5000, "skip -> reveal");
      continue;
    }
    await sleep(100);
    if (phase === "reveal" && host.view.phase === "reveal") await until(() => host.view.phase !== "reveal", 20000, "reveal ends");
  }
  console.log("final standings:", host.view.standings.map((s: any) => `${s.id}:${s.score}`).join(" "));
  assert(host.view.awards !== null, "awards");
  assert(all.every((b) => b.errors.length === 0), "no errors: " + JSON.stringify(all.map((b) => b.errors)));

  // stage screen
  const stage = bot(room.code, "stage");
  stage.ws.close();
  host.send({ type: "again" });
  await until(() => host.view.phase === "lobby", 5000, "again -> lobby");
  all.forEach((b) => b.ws.close());
});

test("seats: the Room learns a seat's friend code from the token, never from the message", async ({ baseURL }) => {
  const { api, bot } = bots(baseURL!);
  const ada = await createPlayer(baseURL!, "Ada");
  assert(/^[A-Z0-9]{6}$/.test(ada.id), "create account " + JSON.stringify(ada.me));
  const { body: seatRoom } = await api("/api/rooms", { method: "POST" });
  const [adaBot, thief] = ["Ada", "Thief"].map((n) => bot(seatRoom.code, n));
  await Promise.all([adaBot.ready, thief.ready]);
  adaBot.send({ type: "join", token: ada.token, name: "Ada", avatar: "🦊" });
  await until(() => adaBot.view?.me, 5000, "join Ada");
  const adaSeat = adaBot.view.players.find((p: any) => p.id === adaBot.view.me);
  assert(adaSeat.friendId === ada.id, "seat should carry the account's friend code, got " + adaSeat.friendId);
  // A client claiming Ada's friend code in its join is refused whole (unknown field); joining plainly, it gets its own
  // seat, not hers.
  thief.send({ type: "join", token: "smoke-thief-" + seatRoom.code, name: "Thief", avatar: "🐼", friendId: ada.id });
  await until(() => thief.errors.length > 0, 5000, "join with a friend code refused");
  assert(thief.errors[0].code === "BAD_MESSAGE", "join with a friend code: " + JSON.stringify(thief.errors));
  thief.errors.length = 0;
  thief.send({ type: "join", token: "smoke-thief-" + seatRoom.code, name: "Thief", avatar: "🐼" });
  await until(() => thief.view?.me, 5000, "join thief");
  assert(thief.view.me !== adaBot.view.me && thief.view.players.length === 2, "thief took Ada's seat");
  assert(thief.view.players.find((p: any) => p.id === thief.view.me).friendId === null, "thief got a friend code");
  await sleep(300);
  assert(adaBot.ws.readyState === WebSocket.OPEN, "Ada's socket was closed by the thief");
  adaBot.ws.close();
  thief.ws.close();
});

test("race: two bots on one clock, the Worker's alone", async ({ baseURL }) => {
  const { api, bot } = bots(baseURL!);
  // 1 min; the test Worker's TEST_TIME_SCALE shortens the clock, not the setting.
  const { body: raceRoom } = await api("/api/rooms", { method: "POST" });
  const racers = ["Ana", "Ben"].map((n) => bot(raceRoom.code, n));
  await Promise.all(racers.map((b) => b.ready));
  for (const [i, b] of racers.entries()) {
    b.send({ type: "join", token: `smoke-race-${raceRoom.code}-${i}`, name: b.name, avatar: "🦊" });
    await until(() => b.view?.me, 5000, "race join " + b.name);
  }
  const [ra, rb] = racers;
  // Only the listed lengths, and a client can't change the server's clock: a message with anything else is refused whole.
  ra.send({ type: "settings", mode: "race", raceMs: 7000, allowRaceMs: 7000, timeScale: 1000 });
  await until(() => ra.errors.length > 0, 5000, "a settings message with unknown fields refused");
  assert(ra.errors[0].code === "BAD_MESSAGE", "unknown fields: " + JSON.stringify(ra.errors));
  ra.errors.length = 0;
  ra.send({ type: "settings", mode: "race" });
  await until(() => ra.view.settings.mode === "race", 5000, "race mode");
  assert(ra.view.settings.raceMs !== 7000, "client-sent raceMs outside the offered lengths was honoured");
  ra.send({ type: "settings", mode: "classic" });
  await until(() => ra.view.settings.mode === "classic", 5000, "classic mode");
  assert((await api(`/api/rooms/${raceRoom.code}`)).body.mode === "classic", "room status mode isn't classic");
  ra.send({ type: "settings", mode: "race" });
  await until(() => ra.view.settings.mode === "race", 5000, "back to race mode");
  ra.send({ type: "settings", raceMs: 60000 });
  await until(() => ra.view.settings.raceMs === 60000, 5000, "race length");
  const raceStart = Date.now();
  ra.send({ type: "start" });
  await until(() => ra.view.phase === "race" && rb.view.phase === "race", 10000, "race phase");
  const raceEndsAt = ra.view.race.endsAt;
  assert(ra.view.race.puzzle && JSON.stringify(ra.view.race.puzzle.board) === JSON.stringify(rb.view.race.puzzle.board), "same first puzzle for everyone");
  ra.send({ type: "race", index: 0, skip: true });
  await until(() => ra.view.race.puzzle.index === 1, 5000, "skip moves A");
  assert(rb.view.race.puzzle.index === 0, "skip by A moved B");
  await until(() => ra.view.phase === "final", 60000 / TIME_SCALE + 10000, "race ends");
  // The clock is the Worker's alone: a client-sent timeScale of 1000 would have ended it within ms.
  assert(raceEndsAt - raceStart >= 60000 / TIME_SCALE, `race clock ${raceEndsAt - raceStart} ms, expected at least ${60000 / TIME_SCALE}`);
  assert(racers.every((b) => b.errors.length === 0), "race errors: " + JSON.stringify(racers.map((b) => b.errors)));
  racers.forEach((b) => b.ws.close());
});
