// A room's lobby, held by bots (plain WebSockets): who sits, who hosts, what the host sets, and what the stage screen
// is shown.
import { ROUND_COUNT, ROUND_LENGTHS_MS } from "@initle/core";
import { AVATAR, newToken } from "../support/api";
import { expect, test } from "../support/fixtures";
import { joinRoom, openRoom, openStage, seatBots } from "../support/room-bot";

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
  deeAgain.send({ type: "join", token: deeToken, name: "Dee", avatar: AVATAR });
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

  const settings = { roundCount: ROUND_COUNT.MAX, roundMs: ROUND_LENGTHS_MS[0] };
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
