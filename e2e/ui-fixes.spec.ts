// UI behaviour that once went wrong: each test pins a fix.
import { CONFIG } from "../packages/core/src/config";
import type { Page } from "@playwright/test";
import { createPlayer, expect, fetch, sleep, storedMe, test } from "./fixtures";

const acceptDialogs = (page: Page) => page.on("dialog", (d) => d.accept());

async function befriend(page: Page, BASE: string, friendCode: string, name: string) {
  await page.goto(`${BASE}/f/${friendCode}`);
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
    await sleep(1500);
    await route.continue();
  });
  const answered = page.waitForResponse("**/api/solo/guess");
  await input.fill("qzxjv wkqz");
  await input.press("Enter");
  await page.getByRole("button", { name: "End run" }).click();
  await answered;
  await sleep(300);
  await expect(page.getByRole("button", { name: "Start playing" })).toBeVisible();
});

test("a friend removal the server refuses keeps the friend and says so", async ({ baseURL, newContext }) => {
  const BASE = baseURL!;
  const alice = await createPlayer(BASE, "Alice");
  const page = await (await newContext()).newPage();
  acceptDialogs(page);
  await befriend(page, BASE, alice.id, "Bob");
  await page.goto(`${BASE}/friends`);
  await page.route("**/api/friends/*", (route) => (route.request().method() === "DELETE" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Remove Alice" }).click();
  await sleep(500);
  await expect(page.getByRole("button", { name: "Remove Alice" })).toBeVisible();
  await expect(page.getByTestId("toast")).toHaveCount(1);
});

test("an invite decline the server refuses keeps the invite and says so", async ({ baseURL, newContext }) => {
  const BASE = baseURL!;
  const alice = await createPlayer(BASE, "Alice");
  const page = await (await newContext()).newPage();
  await befriend(page, BASE, alice.id, "Bob");
  const bob = await storedMe(page);
  const res = await fetch(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-initle-token": alice.token },
    body: JSON.stringify({ invite: [bob.id] }),
  });
  expect(res.ok).toBe(true);
  await page.goto(BASE);
  const decline = page.getByRole("button", { name: "Decline Alice's invite" });
  await decline.waitFor();
  await page.route("**/decline", (route) => route.abort());
  await decline.click();
  await sleep(500);
  await expect(decline).toBeVisible();
  await expect(page.getByTestId("toast")).toHaveCount(1);
});

test("an open dialog keeps focus while the room updates", async ({ baseURL, newContext }) => {
  const BASE = baseURL!;
  const host = await (await newContext()).newPage();
  await host.goto(BASE);
  await host.getByLabel("Your name").fill("Ana");
  await host.getByRole("button", { name: "Create a room" }).click();
  await host.waitForURL(/\/r\//);
  const code = host.url().split("/r/")[1]!;
  await host.getByRole("button", { name: "Menu" }).click();
  const howTo = host.getByRole("dialog").getByRole("button", { name: "How to play" });
  await howTo.focus();

  const guest = await (await newContext()).newPage();
  await guest.goto(BASE);
  await guest.getByLabel("Your name").fill("Bo");
  await guest.getByLabel("Room code").fill(code);
  await guest.getByRole("button", { name: "Join" }).click();
  await expect(host.getByText(`2/${CONFIG.MAX_PLAYERS}`)).toBeAttached();
  await sleep(300);
  expect(await host.evaluate(() => document.activeElement?.textContent)).toBe("How to play");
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
  const BASE = baseURL!;
  const page = await (await newContext()).newPage();
  await page.goto(BASE);
  await page.getByLabel("Your name").fill("Ana");
  await page.getByRole("button", { name: "Create a room" }).click();
  await page.waitForURL(/\/r\//);
  await page.goto(`${BASE}/daily`);
  await page.getByRole("textbox", { name: "Your guess" }).waitFor();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).not.toContain("initle:hosting");
  expect(keys).not.toContain("initle:daily:last");
});

test("the friend-invite name field stays empty once cleared", async ({ baseURL, newContext }) => {
  const BASE = baseURL!;
  const alice = await createPlayer(BASE, "Alice");
  const page = await (await newContext()).newPage();
  await page.goto(BASE);
  await page.getByLabel("Your name").fill("Bob");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Saved" })).toBeVisible();
  await page.goto(`${BASE}/f/${alice.id}`);
  const name = page.getByLabel("Your name");
  await expect(name).toHaveValue("Bob");
  await name.fill("");
  await sleep(300);
  await expect(name).toHaveValue("");
});
