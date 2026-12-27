// Solo practice (#194): pick a length, play random initials from the dev seed against the clock (a correction
// accepted with Enter, a name typed again, a non-name), then the reveal and a report from it. The test Workers' game
// timers run TIME_SCALE times faster, so the 60 s game lasts 12.
// What the review queue keeps of the game is tested on the server (apps/server/test/solo.test.ts).
import { spellingsOf } from "@initle/core";
import { querySeededDatabase } from "../support/database";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";

/** How many of each playable initials' best-known names are read: enough to hold one typed as it is shown. */
const NAMES_READ_PER_INITIALS = 30;
/** Longer than the sped-up game, with room for a busy machine. */
const GAME_OVER_TIMEOUT_MS = 40_000;

type SeededName = { initials: string; name_id: number; name: string };

/** The best-known names for every playable initials in the dev seed, most famous first: read before the clock starts. */
async function readPlayableNames(): Promise<SeededName[]> {
  const rows = await querySeededDatabase(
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

/** Letters no name is spelt with. */
const NOT_A_NAME = "Zq Xvkjqwzp";

test("Solo: a timed game on random initials, then the reveal and a report from it", async ({ baseURL, newContext, shot }) => {
  const names = await readPlayableNames();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "60" }).click();
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  const { toFind, bestKnownOther } = pickNames(names, initials);
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  const newestEntry = page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first();
  const announcement = page.getByRole("main").getByRole("status");

  // One letter too many: a slip the server corrects, and Enter again accepts.
  const misspelt = toFind + toFind.at(-1);
  await input.fill(misspelt);
  await input.press("Enter");
  await expect(page.getByText("Enter to accept", { exact: true })).toBeVisible();
  await expect(announcement).toHaveText(`${misspelt}: did you mean ${toFind}? Enter to accept`);
  await expect(input).toHaveValue(misspelt);
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${toFind}✓`);
  await expect(announcement).toHaveText(`${toFind}: found`);
  await expect(input).toHaveValue("");
  await input.fill(toFind.toLowerCase());
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${toFind}already found`);
  await expect(announcement).toHaveText(`${toFind}: already found`);
  await input.fill(NOT_A_NAME);
  await input.press("Enter");
  await expect(newestEntry).toHaveText(`${NOT_A_NAME}not counted`);
  await expect(announcement).toHaveText(`${NOT_A_NAME}: not counted`);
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
  await expect(didNotCount.getByRole("listitem")).toHaveText([`${NOT_A_NAME}Should count`]);
  await didNotCount.getByRole("button", { name: `Should count: ${NOT_A_NAME}` }).click();
  await expect(didNotCount.getByRole("button", { name: `Reported: ${NOT_A_NAME}` })).toBeDisabled();
  await shot(page, "solo-reveal", 600);

  await page.getByRole("button", { name: "Play again" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
});
