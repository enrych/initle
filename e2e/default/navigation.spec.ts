// Home's entry points: every one leads to its page.
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";

const ENTRIES = [
  { link: /^Play today's Daily/, path: "/daily", heading: "The Daily" },
  { link: /^Solo/, path: "/solo", heading: "Solo practice" },
  { link: /Play with friends/, path: "/play", heading: "Play with friends" },
  { link: /Friends & leaderboards/, path: "/friends", heading: "Friends" },
  { link: "Privacy", path: "/privacy", heading: "Privacy" },
  { link: "About", path: "/about", heading: "About" },
];

test("every entry on Home opens its page", async ({ baseURL, newContext }) => {
  const page = await (await newContext(PHONE)).newPage();
  for (const entry of ENTRIES) {
    await page.goto(baseURL!);
    await page.getByRole("link", { name: entry.link }).click();
    await page.waitForURL((url) => url.pathname === entry.path);
    await expect(page.getByRole("heading", { name: entry.heading, exact: true }).first()).toBeVisible();
  }
});
