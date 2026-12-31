// Home's top bar: the avatar opens the account sheet, where the player's name is picked. And Play with friends, where
// rooms are created and joined.
import { type Page, expect } from "@playwright/test";
import { ASKED_KEY, ASK_MAX } from "../../apps/web/src/features/notifications/push-ask";

/** The top bar's avatar: "Sign in" for a guest, "Your account" once signed in. */
export const avatarButton = (page: Page) => page.getByRole("button", { name: /^(Sign in|Your account)$/ });

/** Picks `name` in the account sheet the avatar opens, saves it and closes the sheet. */
export async function pickName(page: Page, name: string) {
  await avatarButton(page).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Your name").fill(name);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Saved" })).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
}

/**
 * Opens Play with friends to create or join a room. Its first visits ask a player for notifications: this page has
 * been asked as often as it ever is, so no ask covers the page.
 */
export async function openPlayWithFriends(page: Page, baseURL: string) {
  await page.addInitScript(([key, record]) => localStorage.setItem(key, record), [ASKED_KEY, JSON.stringify({ count: ASK_MAX, lastAt: Date.now() })] as const);
  await page.goto(`${baseURL}/play`);
}
