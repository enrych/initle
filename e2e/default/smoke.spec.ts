// API and room smoke tests: health, packs, Daily and Solo basics, room codes, and bots (plain WebSockets) playing a
// full Classic game, taking seats, and racing.
import { ROOM_CODE_RE } from "@initle/core";
import { apiClient, createPlayer, newToken, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { joinRoom, openRoom, ownSeat, type RoomBot } from "../support/room-bot";
import { TIME_SCALE } from "../support/workers";

/** A pack id of the shape custom packs had: they are gone, so nothing may accept one. */
const CUSTOM_PACK_ID = "c_abcdef12";
const RACE_MS = 60_000;

test("health and the built-in packs", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  expect((await api.get("/api/health")).body.ok).toBe(true);
  expect((await api.get("/api/packs")).body.packs.length).toBeGreaterThanOrEqual(6);
});

test("custom packs are gone: no way to make one, and Solo rejects their ids", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const made = await api.post("/api/packs", { name: "Office", lines: ["a b", "c d", "e f", "g h", "i j"] });
  expect(made.status).toBe(404);
  const solo = await api.post("/api/solo/next", { packs: [CUSTOM_PACK_ID] });
  expect(solo.status).toBe(400);
});

test("Daily: a wrong guess advances the stage", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const daily = okBody(await api.get("/api/daily"), "today's Daily");
  expect(daily.board.length).toBeGreaterThan(0);
  const guess = await api.post("/api/daily/guess", { day: daily.day, guess: "zzz", progress: null });
  expect(guess.body).toMatchObject({ stage: 1, done: false });
});

test("Solo: next puzzle without its answer, a wrong guess advances, giving up reveals the answer", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const next = okBody(await api.post("/api/solo/next", { packs: ["idioms"] }), "solo next");
  expect(next.id).toMatch(/^idioms-/);
  expect(next).not.toHaveProperty("answer");
  const guess = okBody(await api.post("/api/solo/guess", { id: next.id, guess: "zzz qqq", progress: null }), "solo guess");
  expect(guess).toMatchObject({ stage: 1, done: false });
  expect(guess.answer).toBeFalsy();
  const givenUp = okBody(await api.post("/api/solo/giveup", { id: next.id, progress: null }), "solo give up");
  expect(givenUp.answer).toEqual(expect.stringMatching(/./));
});

test("room codes: a new room exists, unknown and malformed codes don't", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const { code } = okBody(await api.post("/api/rooms"), "create a room");
  expect(code).toMatch(ROOM_CODE_RE);
  expect((await api.get(`/api/rooms/${code}`)).body.exists).toBe(true);
  for (const unknown of ["BBBB", "BBBBB", "BBBBBB"]) expect((await api.get(`/api/rooms/${unknown}`)).body.exists, unknown).toBe(false);
});

test("3 bots play a full Classic game", async ({ baseURL }) => {
  const bots = await seatBots(baseURL!, ["Ana", "Ben", "Cy"]);
  const [host] = bots;
  expect(host.view().hostId).toBe(host.view().me);

  await expectCustomPackRejected(host);
  host.send({ type: "settings", packs: ["idioms", "movies"], rounds: 5, fake: true });
  await host.waitForView((view) => view.settings.packs.join() === "idioms,movies", "settings");
  host.send({ type: "start" });
  await host.waitForView((view) => view.phase === "intro", "intro");
  await playToTheEnd(bots);

  expect(host.view().awards).not.toBeNull();
  for (const bot of bots) expect(bot.errors, `${bot.name}'s errors`).toEqual([]);
  host.send({ type: "again" });
  await host.waitForView((view) => view.phase === "lobby", "again: back to the lobby");
  for (const bot of bots) bot.close();
});

/** Bots seated in a new room, in order: the first is the host. */
async function seatBots(baseURL: string, names: string[]) {
  const { code } = okBody(await apiClient(baseURL).post("/api/rooms"), "create a room");
  const bots: RoomBot[] = [];
  for (const name of names) bots.push(await joinRoom(baseURL, code, { name, token: newToken() }));
  return bots;
}

async function expectCustomPackRejected(host: RoomBot) {
  host.send({ type: "settings", packs: [CUSTOM_PACK_ID] });
  await expect.poll(() => host.errors.length, { message: "custom pack id rejected" }).toBeGreaterThan(0);
  expect(host.errors[0].code).toBe("BAD_MESSAGE");
  expect(host.view().settings.packs).not.toContain(CUSTOM_PACK_ID);
  host.errors.length = 0;
}

/** Plays every round until the final standings: everyone writes a fake and votes; the host skips each guessing stage,
 * since bots don't know the answers. */
async function playToTheEnd(bots: RoomBot[]) {
  const [host] = bots;
  while (host.view().phase !== "final") {
    const phase = host.view().phase;
    if (phase === "write") await writeFakes(bots);
    else if (phase === "vote") await voteForOthers(bots);
    else if (phase === "play") await skipRound(host);
    else await host.waitForView((view) => view.phase !== phase, `${phase} ends`, 20_000);
  }
}

async function writeFakes(bots: RoomBot[]) {
  const [host] = bots;
  const initials = host
    .view()
    .round!.board.flatMap((tile) => (tile.kind === "word" ? [tile.initial.toLowerCase()] : []));
  // An "&" in the answer (Thelma & Louise) must stay "&" or "and" in a fake.
  bots.forEach((bot, i) => bot.send({ type: "fake", text: initials.map((c) => (c === "&" ? "and" : `${c}${"xyz"[i]}${bot.name.toLowerCase()}`)).join(" ") }));
  await host.waitForView((view) => view.phase !== "write", "write ends early");
}

async function voteForOthers(bots: RoomBot[]) {
  const [host] = bots;
  const round = host.view().round!.index;
  for (const bot of bots) {
    // Each socket gets its own broadcast: this bot's view may not show the vote yet.
    const view = await bot.waitForView((v) => v.phase === "vote" && v.round?.index === round && v.round.options, `vote view of ${bot.name}`);
    bot.send({ type: "vote", option: view.round!.options!.find((option) => !option.mine)!.id });
  }
  await host.waitForView((view) => view.phase !== "vote", "vote ends early");
}

async function skipRound(host: RoomBot) {
  host.send({ type: "skip" });
  await host.waitForView((view) => view.phase === "reveal", "skip: reveal");
}

test("seats: the Room learns a seat's friend code from the token, never from the message", async ({ baseURL }) => {
  const ada = await createPlayer(baseURL!, "Ada");
  const { code } = okBody(await apiClient(baseURL!).post("/api/rooms"), "create a room");
  const adaBot = await joinRoom(baseURL!, code, { name: "Ada", token: ada.token });
  expect(ownSeat(adaBot)!.friendId).toBe(ada.id);
  // A client claiming Ada's friend code in its join is refused whole (unknown field); joining plainly, it gets a seat of
  // its own, not hers.
  const thief = await openRoom(baseURL!, code, "Thief");
  const thiefToken = newToken();
  thief.send({ type: "join", token: thiefToken, name: "Thief", avatar: "🐼", friendId: ada.id });
  await expect.poll(() => thief.errors.map((error) => error.code), { message: "a join claiming a friend code is refused" }).toEqual(["BAD_MESSAGE"]);
  thief.errors.length = 0;
  thief.send({ type: "join", token: thiefToken, name: "Thief", avatar: "🐼" });
  await thief.waitForView((view) => view.me, "join the thief");
  expect(thief.view().me).not.toBe(adaBot.view().me);
  expect(thief.view().players).toHaveLength(2);
  expect(ownSeat(thief)!.friendId).toBeNull();
  // Ada's socket hears the thief arrive, so it outlived the thief's join.
  await adaBot.waitForView((view) => view.players.length === 2, "Ada sees the thief");
  expect(adaBot.isOpen()).toBe(true);
  adaBot.close();
  thief.close();
});

test("race: two bots on one clock, the Worker's alone", async ({ baseURL }) => {
  const [ana, ben] = await seatBots(baseURL!, ["Ana", "Ben"]);
  await expectClientCantSetRaceClock(ana);
  ana.send({ type: "settings", mode: "classic" });
  await ana.waitForView((view) => view.settings.mode === "classic", "Classic mode");
  expect((await apiClient(baseURL!).get(`/api/rooms/${ana.view().code}`)).body.mode).toBe("classic");
  ana.send({ type: "settings", mode: "race" });
  await ana.waitForView((view) => view.settings.mode === "race", "back to race mode");
  // 1 min; the test Worker's TEST_TIME_SCALE shortens the clock, not the setting.
  ana.send({ type: "settings", raceMs: RACE_MS });
  await ana.waitForView((view) => view.settings.raceMs === RACE_MS, "race length");

  const raceStart = Date.now();
  ana.send({ type: "start" });
  await ana.waitForView((view) => view.phase === "race", "race phase");
  await ben.waitForView((view) => view.phase === "race", "race phase");
  const raceEndsAt = ana.view().race!.endsAt;
  expect(ana.view().race!.puzzle!.board).toEqual(ben.view().race!.puzzle!.board);
  ana.send({ type: "race", index: 0, skip: true });
  await ana.waitForView((view) => view.race!.puzzle!.index === 1, "skip moves Ana");
  expect(ben.view().race!.puzzle!.index).toBe(0);
  await ana.waitForView((view) => view.phase === "final", "race ends", RACE_MS / TIME_SCALE + 10_000);
  // A client-sent timeScale of 1000 would have ended the race within milliseconds.
  expect(raceEndsAt - raceStart).toBeGreaterThanOrEqual(RACE_MS / TIME_SCALE);
  for (const bot of [ana, ben]) expect(bot.errors, `${bot.name}'s errors`).toEqual([]);
  for (const bot of [ana, ben]) bot.close();
});

/** Only the listed race lengths, and the clock's speed is never a client's: a message with anything else is refused whole. */
async function expectClientCantSetRaceClock(host: RoomBot) {
  host.send({ type: "settings", mode: "race", raceMs: 7000, allowRaceMs: 7000, timeScale: 1000 });
  await expect.poll(() => host.errors.map((error) => error.code), { message: "a settings message with unknown fields is refused" }).toEqual(["BAD_MESSAGE"]);
  host.errors.length = 0;
  host.send({ type: "settings", mode: "race" });
  const view = await host.waitForView((v) => v.settings.mode === "race", "race mode");
  expect(view.settings.raceMs).not.toBe(7000);
}
