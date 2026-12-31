// Home's top bar: the avatar opens the account sheet, where the player's name is picked.
import { type Page, expect } from "@playwright/test";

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
