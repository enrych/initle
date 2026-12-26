// Friends and the streak board in the browser: two players become friends through an invite link and see each other's
// streak; hiding takes a player off the global board. Removing a friend takes each off the other's list.
import type { Page } from "@playwright/test";
import { apiClient, okBody } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { SEEDED_PLAYERS } from "../support/seeded-players";
import { storedMe, storedToken } from "../support/storage";
import { TEST_NOW } from "../support/workers";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";

test("friends through an invite link, a friend's streak on both boards, hiding from global boards", async ({ baseURL, newContext, shot }) => {
  const lena = SEEDED_PLAYERS.longestStreak;
  const streak = `🔥 ${lena.streak.days}`;
  const alice = await (await newContext(PHONE)).newPage();
  // Lena's phone: a device that holds her player.
  const lenaContext = await newContext(PHONE);
  await lenaContext.clock.setFixedTime(TEST_NOW);
  await lenaContext.addInitScript(
    ({ key, token }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ token, name: "", avatar: "🦊" }));
    },
    { key: IDENTITY_KEY, token: lena.token },
  );
  const lenaPage = await lenaContext.newPage();

  await openFriendsPage(alice, baseURL!);
  const aliceMe = (await storedMe(alice))!;
  await expect(alice.getByText("No friends yet")).toBeVisible();
  await shot(alice, "friends-1-alice-empty");

  await lenaPage.goto(`${baseURL}/f/${aliceMe.id}`);
  await expect(lenaPage.getByText("wants to be friends")).toBeVisible();
  await shot(lenaPage, "friends-2-invite");
  await lenaPage.getByLabel("Your name").fill(lena.name);
  await lenaPage.getByRole("button", { name: "Add friend" }).click();
  await lenaPage.waitForURL(/\/friends$/);
  await expect(friendRow(lenaPage, aliceMe.name)).toBeVisible();

  await alice.reload();
  await expect(friendRow(alice, lena.name)).toContainText(streak);
  await shot(alice, "friends-3-alice-friends");
  await showGlobalBoard(alice);
  await expect(alice.getByRole("listitem").filter({ hasText: lena.name }).first()).toContainText(streak);
  await shot(alice, "friends-4-alice-global");

  await showGlobalBoard(lenaPage);
  await lenaPage.getByRole("switch", { name: "Show me on global boards" }).click();
  // The switch turns off once the server has saved it.
  await expect(lenaPage.getByRole("switch", { name: "Show me on global boards", checked: false })).toBeVisible();
  await alice.reload();
  await showGlobalBoard(alice);
  await expect(alice.getByRole("listitem").filter({ hasText: lena.name })).toHaveCount(0);
});

test("removing a friend takes each off the other's friends list and board", async ({ baseURL, newContext }) => {
  const alice = await openFriendsPage(await (await newContext(PHONE)).newPage(), baseURL!);
  const bob = await openFriendsPage(await (await newContext(PHONE)).newPage(), baseURL!);
  const aliceMe = (await storedMe(alice))!;
  await bob.getByLabel("Friend code").fill(aliceMe.id);
  await bob.getByRole("button", { name: "Add", exact: true }).click();
  await expect(removeButtons(bob)).toHaveCount(1);
  await alice.reload();
  await expect(removeButtons(alice)).toHaveCount(1);

  alice.once("dialog", (dialog) => dialog.accept());
  await removeButtons(alice).click();
  await expect(removeButtons(alice)).toHaveCount(0);
  for (const page of [alice, bob]) {
    await page.reload();
    await expect(page.getByText("No friends yet")).toBeVisible();
    await expect(removeButtons(page)).toHaveCount(0);
    const me = (await storedMe(page))!;
    const board = okBody(await apiClient(baseURL!, { token: await storedToken(page) }).get("/api/friends"), "the friends board").players;
    expect(board.map((row: { id: string }) => row.id)).toEqual([me.id]);
  }
});

async function openFriendsPage(page: Page, baseURL: string) {
  await page.goto(`${baseURL}/friends`);
  await expect(page.getByText("Your friend code")).toBeVisible();
  return page;
}

/** The row of the friend called `name` on the friends list. */
const friendRow = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name: `Remove ${name}` }) });

/** The Remove button of each friend on the friends list. */
const removeButtons = (page: Page) => page.getByRole("button", { name: /^Remove / });

async function showGlobalBoard(page: Page) {
  await page.getByRole("radio", { name: "Global" }).click();
  await expect(page.getByText("Longest streaks")).toBeVisible();
}
