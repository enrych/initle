// The About page: reached from the home footer, it says what the game is and credits where its names come from.
import { TOUCH_PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";

test("About: from the home footer, credits Wikidata and nothing from TMDB", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(TOUCH_PHONE)).newPage();
  await page.goto(baseURL!);
  await page.getByRole("link", { name: "About", exact: true }).click();
  await page.waitForURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(page.getByText("name as many proper names as you can for the initials")).toBeVisible();
  await expect(page.getByRole("link", { name: "Wikidata" })).toHaveAttribute("href", "https://www.wikidata.org");
  await expect(page.getByText(/TMDB/)).toHaveCount(0);
  await shot(page, "about-page", 300);
});
