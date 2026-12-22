// A Worker without a VAPID key: nothing offers notifications.
import { apiClient, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { openPushProfile } from "../support/push-browser";

test("no VAPID key: the account sheet has no notifications row", async ({ baseURL, playwright, channel }) => {
  expect(okBody(await apiClient(baseURL!).get("/api/push/key"), "the push key").key).toBeNull();
  const { page, close } = await openPushProfile(playwright.chromium, baseURL!, channel);
  try {
    await page.getByRole("button", { name: "Sign in" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    // The row depends on the push key: once every request has answered, the sheet shows whatever it will.
    await page.waitForLoadState("networkidle");
    await expect(sheet.getByText("Notifications", { exact: true })).toHaveCount(0);
  } finally {
    await close();
  }
});
