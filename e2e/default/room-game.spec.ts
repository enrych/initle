// A game in a room (#193): a host in the browser and two bots play two rounds on initials from the dev seed, scored
// 1 + the players who missed a name, while a TV shows the stage screen; then the host ends the game. The test Workers'
// timers run TIME_SCALE times faster: a 120 s round lasts 24, a reveal 6, so the host pauses a reveal to read it. The rules at the edges (the deadline, a
// pause, a newcomer, limits) are tested on the server (apps/server/test/room-game.test.ts).
import type { EntryResult, RoundsView } from "@initle/core";
import type { Page } from "@playwright/test";
import { PHONE, TV } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { type RoomBot, joinRoom, seatBots } from "../support/room-bot";
import { newToken } from "../support/api";
import { type SeededAlias, labelsTypedAsShown, readPlayableAliases } from "../support/seeded-names";
import { openPlayWithFriends, pickName } from "../support/home";

/** Longer than a sped-up round and its reveal, with room for a busy machine. */
const PHASE_TIMEOUT_MS = 30_000;

let entryIds = 0;

/** A bot types `text` and waits for what became of it. */
async function botEnters(bot: RoomBot, text: string): Promise<EntryResult> {
  const entryId = ++entryIds;
  bot.send({ type: "entry", entryId, text });
  let result: EntryResult | undefined;
  await expect
    .poll(() => {
      const reply = bot.received.map((message) => JSON.parse(message)).find((message) => message.type === "entry-result" && message.entryId === entryId);
      result = reply?.result;
      return result;
    }, { message: `${bot.name}: what became of "${text}"` })
    .toBeDefined();
  return result!;
}

/** The browser types `text` and sees it counted. */
async function browserFinds(page: Page, initials: string, text: string) {
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  await input.fill(text);
  await input.press("Enter");
  await expect(page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first()).toHaveText(`${text}✓`);
}

const roundOf = (view: RoundsView) => view.round!;
const scores = (view: RoundsView) => Object.fromEntries(view.players.map((player) => [player.name, player.score]));

/** Two different names typed as shown for the round's initials. */
function namesFor(aliases: SeededAlias[], initials: string): [string, string] {
  const [first, second] = labelsTypedAsShown(aliases, initials);
  return [first!, second!];
}

test("a room game: two rounds scored 1 + the players who missed each name, the stage screen showing no answers until the reveal", async ({ baseURL, newContext, shot }) => {
  const names = await readPlayableAliases();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(baseURL!);
  await pickName(page, "Ana");
  await openPlayWithFriends(page, baseURL!);
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  const code = page.url().split("/r/")[1]!;
  await expect(page.getByText("👑 Host"), "Ana, first in, hosts").toBeVisible();
  const ben = await joinRoom(baseURL!, code, { name: "Ben", token: newToken() });
  const cy = await joinRoom(baseURL!, code, { name: "Cy", token: newToken() });
  const tv = await (await newContext(TV)).newPage();
  await tv.goto(`${baseURL}/stage/${code}`);
  await expect(tv.getByText("Cy", { exact: true })).toBeVisible();

  await page.getByRole("radiogroup", { name: "Rounds" }).getByRole("radio", { name: "3" }).click();
  await page.getByRole("radiogroup", { name: "Seconds per round" }).getByRole("radio", { name: "120" }).click();
  await ben.waitForView((view) => view.settings.roundCount === 3 && view.settings.roundMs === 120_000, "the host's settings");
  await page.getByRole("button", { name: "Start" }).click();

  // Round 1: Ana and Ben both find one name (2 points each), Ben alone another (3), Cy nothing.
  const first = roundOf(await ben.waitForView((view) => view.phase === "round", "round 1"));
  const [shared, bensOwn] = namesFor(names, first.initials);
  await browserFinds(page, first.initials, shared);
  expect(await botEnters(ben, shared)).toMatchObject({ result: "accepted", alias: shared });
  expect(await botEnters(ben, bensOwn)).toMatchObject({ result: "accepted", alias: bensOwn });
  expect(await botEnters(cy, "Zq Xvkjqwzp")).toMatchObject({ result: "not_counted" });
  await expect(page.getByRole("listitem", { name: "Ben: 2" })).toBeVisible();
  await expect(tv.getByRole("listitem", { name: "Ben: 2" }), "the TV shows each player's count").toBeVisible();
  await expect(tv.getByText(shared), "the TV never shows a name while the round is played").toHaveCount(0);
  // The input stays above a phone's keyboard: in the top half of the screen.
  const inputBox = (await page.getByRole("textbox").boundingBox())!;
  expect(inputBox.y + inputBox.height).toBeLessThan(PHONE.viewport!.height / 2);
  await shot(page, "room-round", 300);

  const namesFound = page.getByRole("region", { name: "Names found" });
  await expect(namesFound, "round 1's reveal").toBeVisible({ timeout: PHASE_TIMEOUT_MS });
  await page.getByRole("button", { name: "Pause game" }).click();
  const firstReveal = await ben.waitForView((view) => view.phase === "reveal" && view.paused !== null, "round 1's reveal, paused");
  expect(firstReveal.reveal!.names.map(({ alias, points }) => [alias, points]).sort()).toEqual([[bensOwn, 3], [shared, 2]].sort());
  expect(scores(firstReveal)).toEqual({ Ana: 2, Ben: 5, Cy: 0 });
  await expect(namesFound.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Your names" }).getByRole("listitem")).toHaveText([`${shared}Shouldn't count`]);
  await expect(tv.getByRole("region", { name: "Names found" }).getByText(bensOwn), "the TV reveals the names").toBeVisible();
  await shot(page, "room-reveal");
  await page.getByRole("button", { name: "▶ Resume" }).click();

  // Round 2: Ana alone finds a name: 3 points.
  const second = roundOf(await ben.waitForView((view) => view.phase === "round" && view.round!.index === 1, "round 2", PHASE_TIMEOUT_MS));
  await browserFinds(page, second.initials, namesFor(names, second.initials)[0]);
  await ben.waitForView((view) => view.phase === "reveal" && view.round!.index === 1, "round 2's reveal", PHASE_TIMEOUT_MS);
  expect(scores(ben.view())).toEqual({ Ana: 5, Ben: 5, Cy: 0 });

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "End game now" }).click();
  const final = await ben.waitForView((view) => view.phase === "final", "the leaderboard");
  expect(final.standings!.map(({ score, rank }) => [score, rank])).toEqual([[5, 1], [5, 1], [0, 3]]);
  await expect(page.getByRole("heading", { name: "Game over!" })).toBeVisible();
  await expect(tv.getByRole("heading", { name: "Game over!" })).toBeVisible();
  await shot(page, "room-final", 1_500);

  await page.getByRole("button", { name: "Play again" }).click();
  await cy.waitForView((view) => view.phase === "lobby", "back in the lobby");
  for (const bot of [ben, cy]) bot.close();
});

test("a newcomer during a game waits on the game, then takes a seat in the lobby", async ({ baseURL, newContext }) => {
  const [host, ben] = await seatBots(baseURL!, ["Ana", "Ben"]);
  const code = host.view().code;
  host.send({ type: "start" });
  await host.waitForView((view) => view.phase === "round", "the game started");

  const page = await (await newContext(PHONE)).newPage();
  await page.goto(baseURL!);
  await pickName(page, "Dee");
  await openPlayWithFriends(page, baseURL!);
  await page.getByLabel("Room code").fill(code);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("heading", { name: "Game in progress" })).toBeVisible();

  host.send({ type: "end" });
  host.send({ type: "again" });
  await host.waitForView((view) => view.players.some((player) => player.name === "Dee"), "Dee takes a seat once the room is in the lobby");
  await expect(page.getByRole("radiogroup", { name: "Rounds" })).toBeVisible();
  for (const bot of [host, ben]) bot.close();
});
