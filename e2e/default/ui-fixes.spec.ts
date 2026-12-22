// UI behaviour that once went wrong: each test pins a fix.
import { CONFIG } from "@initle/core";
import type { Page } from "@playwright/test";
import { createPlayer, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { storedFriendCode } from "../support/storage";

/** Long enough for a late reply or a stray re-render to undo what the test just checked. */
const SETTLE_MS = 300;

const acceptDialogs = (page: Page) => page.on("dialog", (dialog) => dialog.accept());

async function befriend(page: Page, baseURL: string, friendCode: string, name: string) {
  await page.goto(`${baseURL}/f/${friendCode}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Add friend & play" }).click();
  await page.waitForURL(/\/daily/);
}

test("Solo: End run while a guess is on its way ends the run", async ({ baseURL, newContext }) => {
  const page = await (await newContext()).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("button", { name: "Start playing" }).click();
  const input = page.getByRole("textbox", { name: "Your guess" });
  await input.waitFor();
  await page.route("**/api/solo/guess", async (route) => {
    await page.waitForTimeout(1500);
    await route.continue();
  });
  const answered = page.waitForResponse("**/api/solo/guess");
  await input.fill("qzxjv wkqz");
  await input.press("Enter");
  await page.getByRole("button", { name: "End run" }).click();
  await answered;
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByRole("button", { name: "Start playing" })).toBeVisible();
});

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
  await host.getByLabel("Your name").fill("Ana");
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForURL(/\/r\//);
  const code = host.url().split("/r/")[1]!;
  await host.getByRole("button", { name: "Menu" }).click();
  const howTo = host.getByRole("dialog").getByRole("button", { name: "How to play" });
  await howTo.focus();

  const guest = await (await newContext()).newPage();
  await guest.goto(baseURL!);
  await guest.getByLabel("Your name").fill("Bo");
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
  await expect(dialog).toContainText(`A Classic game is ${CONFIG.ROUNDS_MIN}–${CONFIG.ROUNDS_MAX} rounds of two kinds`);
  await expect(dialog).toContainText(`${CONFIG.STAGE_POINTS[0]} → ${CONFIG.STAGE_POINTS.at(-1)} points by hint`);
});

test("no storage key is written that nothing reads", async ({ baseURL, newContext }) => {
  const page = await (await newContext()).newPage();
  await page.goto(baseURL!);
  await page.getByLabel("Your name").fill("Ana");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  await page.goto(`${baseURL}/daily`);
  await page.getByRole("textbox", { name: "Your guess" }).waitFor();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).not.toContain("initle:hosting");
  expect(keys).not.toContain("initle:daily:last");
});

test("the friend-invite name field stays empty once cleared", async ({ baseURL, newContext }) => {
  const alice = await createPlayer(baseURL!, "Alice");
  const page = await (await newContext()).newPage();
  await page.goto(baseURL!);
  await page.getByLabel("Your name").fill("Bob");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Saved" })).toBeVisible();
  await page.goto(`${baseURL}/f/${alice.id}`);
  const name = page.getByLabel("Your name");
  await expect(name).toHaveValue("Bob");
  await name.fill("");
  await page.waitForTimeout(SETTLE_MS);
  await expect(name).toHaveValue("");
});
