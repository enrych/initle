// Solo practice (#194): pick a length, play random initials from the dev seed against the clock, then the reveal
// and a report from it. The test Workers' game timers run TIME_SCALE times faster, so the 60 s game lasts 12.
import { spellingsOf } from "@initle/core";
import { randomBytes } from "node:crypto";
import { queryDatabase } from "../support/database";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { runHourlyJob } from "../support/hourly-job";

/** How many of each playable initials' best-known names are read: enough to hold one typed as it is shown. */
const NAMES_READ_PER_INITIALS = 30;
/** Longer than the sped-up game, with room for a busy machine. */
const GAME_OVER_TIMEOUT_MS = 40_000;

type SeededName = { initials: string; name_id: number; name: string };

/** The best-known names for every playable initials in the dev seed, most famous first: read before the clock starts. */
async function readPlayableNames(): Promise<SeededName[]> {
  const rows = await queryDatabase(
    "default",
    "SELECT initials, name_id, name FROM (" +
      "SELECT s.initials, n.id AS name_id, n.name, ROW_NUMBER() OVER (PARTITION BY s.initials ORDER BY n.fame DESC, n.id) AS place " +
      "FROM (SELECT DISTINCT initials, name_id FROM name_spellings WHERE initials IN (SELECT initials FROM playable_initials)) s " +
      `JOIN names n ON n.id = s.name_id) WHERE place <= ${NAMES_READ_PER_INITIALS} ORDER BY initials, place`,
  );
  return rows as SeededName[];
}

/** A name to type for `initials` (one that fits them as it is shown), and the best-known other name for them. */
function pickNames(names: SeededName[], initials: string) {
  const ranked = names.filter((name) => name.initials === initials);
  const toFind = ranked.find((name) => spellingsOf(name.name).some((spelling) => spelling.initials === initials))!;
  const bestKnownOther = ranked.find((name) => name.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, bestKnownOther: bestKnownOther.name };
}

/** Letters no name is spelt with, new each run: the review queue counts per text. */
const madeUpEntry = () => `Zq ${[...randomBytes(8)].map((byte) => String.fromCharCode(97 + (byte % 26))).join("")}`;

test("Solo: a timed game on random initials, then the reveal and a report from it", async ({ baseURL, newContext, shot }) => {
  // The hourly job derives the playable initials from the seed.
  await runHourlyJob(baseURL!);
  const names = await readPlayableNames();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "60" }).click();
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  const { toFind, bestKnownOther } = pickNames(names, initials);
  const notAName = madeUpEntry();
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  const newestEntry = page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first();

  await input.fill(toFind);
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${toFind}✓`);
  await expect(input).toHaveValue("");
  await input.fill(toFind.toLowerCase());
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${toFind}already found`);
  await input.fill(notAName);
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${notAName}not counted`);
  await expect(page.getByText("1 name", { exact: true })).toBeVisible();
  // The input stays above a phone's keyboard: in the top half of the screen.
  const inputBox = (await input.boundingBox())!;
  expect(inputBox.y + inputBox.height).toBeLessThan(PHONE.viewport!.height / 2);
  await shot(page, "solo-play", 300);

  const yourNames = page.getByRole("region", { name: "Your names" });
  await expect(yourNames.getByRole("listitem")).toHaveText([`${toFind}Shouldn't count`], { timeout: GAME_OVER_TIMEOUT_MS });
  await expect(page.getByText("1 name", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Famous ones you missed" }).getByRole("listitem").first()).toHaveText(bestKnownOther);
  const didNotCount = page.getByRole("region", { name: "Didn't count" });
  await expect(didNotCount.getByRole("listitem")).toHaveText([`${notAName}Should count`]);
  await didNotCount.getByRole("button", { name: "Should count" }).click();
  await expect(didNotCount.getByRole("button", { name: "Reported" })).toBeDisabled();
  await shot(page, "solo-reveal", 600);

  const queued = await queryDatabase("default", `SELECT kind, initials, count FROM entry_reviews WHERE text = '${notAName.toLowerCase()}' ORDER BY kind`);
  expect(queued).toEqual([
    { kind: "not_counted", initials, count: 1 },
    { kind: "should_count", initials, count: 1 },
  ]);

  await page.getByRole("button", { name: "Play again" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
});
