// A room's lobby, held by bots (plain WebSockets): who sits, who hosts, what the host sets, and what the stage screen
// is shown, a TV's browser included.
import { type DifficultyLevel, ROUND_COUNT, ROUND_LENGTHS_MS } from "@initle/core";
import type { WebSocketRoute } from "@playwright/test";
import { createPlayer, newToken, okBody } from "../support/api";
import { TV } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { joinRoom, openRoom, openStage, ownSeat, seatBots } from "../support/room-bot";

test("seats: a kicked player can't come back, hosting is handed over and passes on when the host leaves", async ({ baseURL }) => {
  const [ana, ben, cy] = await seatBots(baseURL!, ["Ana", "Ben", "Cy"]);
  const code = ana.view().code;
  const deeToken = newToken();
  const dee = await joinRoom(baseURL!, code, { name: "Dee", token: deeToken });

  ana.send({ type: "kick", target: dee.view().me });
  await ana.waitForView((view) => view.players.length === 3, "Dee is gone");
  await expect.poll(() => dee.events, { message: "Dee hears he was removed" }).toContainEqual({ type: "kicked", playerId: dee.view().me });
  await expect.poll(() => dee.isOpen(), { message: "Dee's socket is closed" }).toBe(false);
  const deeAgain = await openRoom(baseURL!, code, "Dee");
  deeAgain.send({ type: "join", token: deeToken, name: "Dee" });
  await expect.poll(() => deeAgain.errors.map((error) => error.code), { message: "Dee can't rejoin" }).toEqual(["BANNED"]);
  deeAgain.close();

  ana.send({ type: "host", target: ben.view().me });
  await ben.waitForView((view) => view.hostId === view.me, "Ben hosts");
  ana.send({ type: "kick", target: cy.view().me });
  await expect.poll(() => ana.errors.map((error) => error.code), { message: "Ana no longer hosts" }).toEqual(["NOT_HOST"]);

  cy.close();
  await ana.waitForView((view) => view.players.find((player) => player.name === "Cy")?.connected === false, "Cy left, his seat stays");
  ben.close();
  await ana.waitForView((view) => view.hostId === view.me, "Ana hosts once Ben has left");
  ana.close();
});

test("the host's settings reach every seat and the stage screen; nobody else's do", async ({ baseURL }) => {
  const [ana, ben] = await seatBots(baseURL!, ["Ana", "Ben"]);
  const stage = await openStage(baseURL!, ana.view().code);
  const shown = await stage.waitForView((view) => view.players.length === 2, "the stage screen shows the lobby");
  expect(shown).toMatchObject({ me: null, phase: "lobby", round: null });
  expect(shown.players.map((player) => player.name)).toEqual(["Ana", "Ben"]);

  const settings = { roundCount: ROUND_COUNT.MAX, roundMs: ROUND_LENGTHS_MS[0], levels: ["hard", "impossible"] satisfies DifficultyLevel[] };
  ana.send({ type: "settings", ...settings });
  for (const seat of [ana, ben, stage]) await seat.waitForView((view) => view.settings.roundCount === settings.roundCount, `${seat.name}: the host's settings`);
  expect(stage.view().settings).toEqual(settings);

  ben.send({ type: "settings", roundCount: ROUND_COUNT.MIN });
  await expect.poll(() => ben.errors.map((error) => error.code), { message: "Ben isn't the host" }).toEqual(["NOT_HOST"]);
  ben.send({ type: "settings", roundCount: ROUND_COUNT.MAX + 1 });
  await expect.poll(() => ben.errors.map((error) => error.code), { message: "a round count nobody can pick" }).toEqual(["NOT_HOST", "BAD_MESSAGE"]);
  expect(ana.view().settings).toEqual(settings);
  for (const bot of [ana, ben, stage]) bot.close();
});

test("the stage screen is shown who is seated, never a friend code: anyone with the room's code can open it", async ({ baseURL }) => {
  const ada = await createPlayer(baseURL!, "Ada");
  const { code } = okBody(await ada.api.post("/api/rooms"), "create a room");
  const adaBot = await joinRoom(baseURL!, code, { name: "Ada", token: ada.token });
  expect(ownSeat(adaBot)!.friendId).toBe(ada.id);

  const stage = await openStage(baseURL!, code);
  const shown = await stage.waitForView((view) => view.players.length === 1, "the stage screen shows Ada");
  expect(shown.players).toMatchObject([{ name: "Ada", friendId: null }]);
  expect(stage.received.join("")).not.toContain(ada.id);
  for (const bot of [adaBot, stage]) bot.close();
});

test("a TV's stage screen shows the lobby, and reconnects on its own after its connection drops", async ({ baseURL, newContext }) => {
  const [ana] = await seatBots(baseURL!, ["Ana"]);
  const code = ana.view().code;
  const tv = await (await newContext(TV)).newPage();
  const tvSockets: WebSocketRoute[] = [];
  await tv.routeWebSocket(/\/parties\/room\//, (socket) => {
    socket.connectToServer();
    tvSockets.push(socket);
  });
  await tv.goto(`${baseURL}/stage/${code}`);
  await expect(tv.getByText("Ana", { exact: true })).toBeVisible();

  await tvSockets[0]!.close();
  await expect(tv.getByText("Reconnecting…")).toBeVisible();
  const ben = await joinRoom(baseURL!, code, { name: "Ben", token: newToken() });
  await expect(tv.getByText("Ben", { exact: true }), "the TV, back, shows who joined meanwhile").toBeVisible();
  await expect(tv.getByText("Reconnecting…")).toBeHidden();
  expect(tvSockets).toHaveLength(2);

  for (const bot of [ana, ben]) bot.close();
});

test("a TV whose first connect fails says it is reconnecting, then shows the lobby", async ({ baseURL, newContext }) => {
  const [ana] = await seatBots(baseURL!, ["Ana"]);
  const tv = await (await newContext(TV)).newPage();
  let connects = 0;
  await tv.routeWebSocket(/\/parties\/room\//, (socket) => {
    if (++connects === 1) return void socket.close();
    socket.connectToServer();
  });
  await tv.goto(`${baseURL}/stage/${ana.view().code}`);
  await expect(tv.getByText("Reconnecting…")).toBeVisible();
  await expect(tv.getByText("Ana", { exact: true })).toBeVisible();
  await expect(tv.getByText("Reconnecting…")).toBeHidden();
  ana.close();
});
