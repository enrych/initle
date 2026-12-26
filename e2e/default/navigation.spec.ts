// Home's entry points: every one leads to a page. A mode whose game isn't built yet says so, and leads back home.
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";

const ENTRIES = [
  { link: /^Daily/, path: "/daily", heading: "The Daily", comingSoon: true },
  { link: /^Solo/, path: "/solo", heading: "Solo practice", comingSoon: false },
  { link: /Play with friends/, path: "/play", heading: "Play with friends", comingSoon: false },
  { link: /Friends & leaderboards/, path: "/friends", heading: "Friends", comingSoon: false },
  { link: "Privacy", path: "/privacy", heading: "Privacy", comingSoon: false },
  { link: "About", path: "/about", heading: "About", comingSoon: false },
];

test("every entry on Home opens its page; a mode still to come says so and leads back home", async ({ baseURL, newContext, shot }) => {
  const page = await (await newContext(PHONE)).newPage();
  for (const entry of ENTRIES) {
    await page.goto(baseURL!);
    await page.getByRole("link", { name: entry.link }).click();
    await page.waitForURL((url) => url.pathname === entry.path);
    await expect(page.getByRole("heading", { name: entry.heading, exact: true }).first()).toBeVisible();
    if (!entry.comingSoon) continue;
    await expect(page.getByText("Coming soon.")).toBeVisible();
    await shot(page, `navigation${entry.path.replace("/", "-")}`, 300);
    await page.getByRole("link", { name: "Home" }).last().click();
    await page.waitForURL((url) => url.pathname === "/");
  }
});
