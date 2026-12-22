// The About page: reached from the home footer, it credits where the titles come from, with the notice and logo TMDB's
// API terms ask for.
import { TOUCH_PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";

test("About: from the home footer, credits Wikidata and TMDB with its notice and logo", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(TOUCH_PHONE)).newPage();
  await page.goto(baseURL!);
  await page.getByRole("link", { name: "About", exact: true }).click();
  await page.waitForURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Wikidata" })).toHaveAttribute("href", "https://www.wikidata.org");
  await expect(page.getByText("This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.")).toBeVisible();
  const logo = page.getByRole("img", { name: "TMDB" });
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), "the logo loads").toBe(true);
  await shot(page, "about-page", 300);
});
