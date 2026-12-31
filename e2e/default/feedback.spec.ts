// Feedback (#141, #263): sent from the account sheet, it is emailed to the owner while the player waits and never
// stored (wrangler dev's email binding logs the email instead of sending it).
import { FEEDBACK_NOT_SENT } from "@initle/core";
import type { Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { queryDatabase } from "../support/database";
import { IPHONE_SAFARI_UA, PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { FEEDBACK_RECIPIENT, workerDir } from "../support/workers";

const FEEDBACK_API = "**/api/feedback";
const workerLog = () => readFileSync(`${workerDir("default")}/worker.log`, "utf8");
const uniqueMessage = () => `The keyboard covers the guess box ${randomBytes(4).toString("hex")}`;

async function openFeedbackSheet(page: Page) {
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Send feedback" }).click();
  return page.getByRole("dialog", { name: "Send feedback" });
}

test("Send feedback from the account sheet: emailed with the page it came from, and not stored", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext({ ...PHONE, userAgent: IPHONE_SAFARI_UA })).newPage();
  const message = uniqueMessage();
  await page.goto(`${baseURL}/friends`);
  const sheet = await openFeedbackSheet(page);

  await expect(sheet.getByRole("radio", { name: "Bug" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("button", { name: "Send" })).toBeDisabled();
  await sheet.getByLabel("Your message").fill(message);
  await sheet.getByLabel("Your contact (optional)").fill("tester@example.com");
  await shot(page, "feedback-sheet", 300);
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Thanks! We read every message.")).toBeVisible();
  await expect(sheet).toBeHidden();

  await expect.poll(workerLog).toContain(`Subject: Initle bug: ${message}`);
  expect(workerLog()).toContain(`To: ${FEEDBACK_RECIPIENT}`);
  expect(await queryDatabase("default", "SELECT count(*) AS rows FROM feedback WHERE message = ?", [message])).toEqual([{ rows: 0 }]);
});

test("A feedback that couldn't be sent stays in the form, says so, and sends on a retry", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  const message = uniqueMessage();
  await page.goto(`${baseURL}/friends`);
  const sheet = await openFeedbackSheet(page);
  await page.route(FEEDBACK_API, (route) => route.fulfill({ status: 502, json: { error: FEEDBACK_NOT_SENT } }));

  await sheet.getByLabel("Your message").fill(message);
  await sheet.getByLabel("Your contact (optional)").fill("tester@example.com");
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(FEEDBACK_NOT_SENT)).toBeVisible();
  await expect(sheet.getByLabel("Your message")).toHaveValue(message);
  await expect(sheet.getByLabel("Your contact (optional)")).toHaveValue("tester@example.com");

  await page.unroute(FEEDBACK_API);
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Thanks! We read every message.")).toBeVisible();
  await expect.poll(workerLog).toContain(`Subject: Initle bug: ${message}`);
});
