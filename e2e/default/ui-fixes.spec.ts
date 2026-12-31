// UI behaviour that once went wrong: each test pins a fix.
import { CONFIG } from "@initle/core";
import type { Page } from "@playwright/test";
import { createPlayer, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { storedFriendCode } from "../support/storage";
import { openPlayWithFriends, pickName } from "../support/home";
import { GAME_EXAMPLE } from "../../apps/web/src/shared/game/example";
import { spacedInitials } from "../../apps/web/src/shared/game/initials";

/** Long enough for a late reply or a stray re-render to undo what the test just checked. */
const SETTLE_MS = 300;

const acceptDialogs = (page: Page) => page.on("dialog", (dialog) => dialog.accept());

async function befriend(page: Page, baseURL: string, friendCode: string, name: string) {
  await page.goto(`${baseURL}/f/${friendCode}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Add friend" }).click();
  await page.waitForURL(/\/friends$/);
}

test("a friend removal the server refuses keeps the friend and says so", async ({ baseURL, newContext }) => {
  const alice = await createPlayer(baseURL!, "Alice");
  const page = await (await newContext()).newPage();
  acceptDialogs(page);
  await befriend(page, baseURL!, alice.id, "Bob");
  await page.goto(`${baseURL}/friends`);
  await page.route("**/api/friends/*", (route) => (route.request().method() === "DELETE" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Remove Alice" }).click();
  await expect(page.getByTestId("toast")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Alice" })).toBeVisible();
});

test("an invite decline the server refuses keeps the invite and says so", async ({ baseURL, newContext }) => {
  const alice = await createPlayer(baseURL!, "Alice");
  const page = await (await newContext()).newPage();
  await befriend(page, baseURL!, alice.id, "Bob");
  const bob = await storedFriendCode(page);
  okBody(await alice.api.post("/api/rooms", { invite: [bob] }), "Alice invites Bob");
  await page.goto(baseURL!);
  const decline = page.getByRole("button", { name: "Decline Alice's invite" });
  await decline.waitFor();
  await page.route("**/decline", (route) => route.abort());
  await decline.click();
  await expect(page.getByTestId("toast")).toHaveCount(1);
  await expect(decline).toBeVisible();
});

test("an open dialog keeps focus while the room updates", async ({ baseURL, newContext }) => {
  const host = await (await newContext()).newPage();
  await host.goto(baseURL!);
  await pickName(host, "Ana");
  await openPlayWithFriends(host, baseURL!);
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForURL(/\/r\//);
  const code = host.url().split("/r/")[1]!;
  await host.getByRole("button", { name: "Menu" }).click();
  const howTo = host.getByRole("dialog").getByRole("button", { name: "How to play" });
  await howTo.focus();

  const guest = await (await newContext()).newPage();
  await guest.goto(baseURL!);
  await pickName(guest, "Bo");
  await openPlayWithFriends(guest, baseURL!);
  await guest.getByLabel("Room code").fill(code);
  await guest.getByRole("button", { name: "Join" }).click();
  await expect(host.getByText(`2/${CONFIG.MAX_PLAYERS}`)).toBeAttached();
  await host.waitForTimeout(SETTLE_MS);
  await expect(howTo).toBeFocused();
});

test("How to play states the real rules", async ({ baseURL, newContext }) => {
  const page = await (await newContext()).newPage();
  await page.goto(baseURL!);
  await page.getByRole("button", { name: "How to play" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Name as many proper names as you can that fit them");
  await expect(dialog.getByRole("img", { name: spacedInitials(GAME_EXAMPLE.initials) })).toBeVisible();
  await expect(dialog).toContainText("Proper names only");
  await expect(dialog).toContainText("If you can say “a ___” or “my ___” about it");
  const examples = dialog.getByRole("list", { name: "Examples" });
  await expect(examples).toContainText("Red Panda ✗");
  await expect(examples).toContainText("Rocky II ✓");
  await expect(dialog).toContainText("Playing keeps your streak, even if you find none");
  await expect(dialog).toContainText("A name scores 1 point, plus 1 for every player in the round who missed it");
});

test("no storage key is written that nothing reads", async ({ baseURL, newContext }) => {
  const page = await (await newContext()).newPage();
  await openPlayWithFriends(page, baseURL!);
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  await page.goto(`${baseURL}/friends`);
  await page.getByText("Your friend code").waitFor();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).not.toContain("initle:hosting");
  expect(keys).not.toContain("initle:daily:last");
});

test("the friend-invite name field stays empty once cleared", async ({ baseURL, newContext }) => {
  const alice = await createPlayer(baseURL!, "Alice");
  const page = await (await newContext()).newPage();
  await page.goto(baseURL!);
  await pickName(page, "Bob");
  await page.goto(`${baseURL}/f/${alice.id}`);
  const name = page.getByLabel("Your name");
  await expect(name).toHaveValue("Bob");
  await name.fill("");
  await page.waitForTimeout(SETTLE_MS);
  await expect(name).toHaveValue("");
});
