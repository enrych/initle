// Feedback (#141): sent from the account sheet on the Daily, it is stored with its context and emailed to the owner
// (wrangler dev's email binding logs the email instead of sending it).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { queryDatabase } from "../support/database";
import { IPHONE_SAFARI_UA, PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { FEEDBACK_RECIPIENT, TEST_NOW, workerDir } from "../support/workers";

const workerLog = () => readFileSync(`${workerDir("default")}/worker.log`, "utf8");

test("Send feedback from the account sheet: stored with the Daily's context, and emailed", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext({ ...PHONE, userAgent: IPHONE_SAFARI_UA })).newPage();
  const message = `The keyboard covers the guess box ${randomBytes(4).toString("hex")}`;
  await page.goto(`${baseURL}/daily`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Send feedback" }).click();

  const sheet = page.getByRole("dialog", { name: "Send feedback" });
  await expect(sheet.getByRole("radio", { name: "Bug" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("button", { name: "Send" })).toBeDisabled();
  await sheet.getByLabel("Your message").fill(message);
  await sheet.getByLabel("Your contact (optional)").fill("tester@example.com");
  await shot(page, "feedback-sheet", 300);
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Thanks! We read every message.")).toBeVisible();
  await expect(sheet).toBeHidden();

  const rows = await queryDatabase("default", `SELECT kind, contact, page, room_code, daily_date, os, browser, length(app_version) > 0 AS has_version FROM feedback WHERE message = '${message}'`);
  expect(rows).toEqual([
    { kind: "bug", contact: "tester@example.com", page: "/daily", room_code: null, daily_date: TEST_NOW.slice(0, 10), os: "iOS", browser: "Safari", has_version: 1 },
  ]);
  await expect.poll(workerLog).toContain(`Subject: Initle bug: ${message}`);
  expect(workerLog()).toContain(`To: ${FEEDBACK_RECIPIENT}`);
});
