// Solo practice (#194): pick a length, play random initials from the dev seed against the clock (a correction
// accepted with Enter, a name typed again, a non-name), then the reveal and a report from it. The test Workers' game
// timers run TIME_SCALE times faster, so the 60 s game lasts 12.
// What the review queue keeps of the game is tested on the server (apps/server/test/solo.test.ts).
import { matchKey } from "@initle/core";
import { canBeMisspelt, nearCertainSpelling } from "../../apps/server/src/names/misspelling";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { type SeededSpelling, readPlayableSpellings } from "../support/seeded-names";

/** Longer than the sped-up game, with room for a busy machine. */
const GAME_OVER_TIMEOUT_MS = 40_000;

/**
 * For `initials`: a name to find, typed first with one letter too many (a slip the server corrects to it alone), and
 * the best-known other name, which the reveal lists first once that one is found. Picked by the server's own rules
 * (apps/server/src/names): not every name's slip is corrected ("Dune" is too short, "Australiaa" is as near to
 * "Australias"), and the reveal ranks well-known spellings by their fame.
 */
function pickNames(spellings: SeededSpelling[], initials: string) {
  const underInitials = spellings.filter((spelling) => spelling.initials === initials);
  const wellKnown = underInitials.filter((spelling) => spelling.is_well_known).sort((a, b) => b.spelling_fame - a.spelling_fame || a.name_id - b.name_id);
  const wellKnownKeys = wellKnown.map((spelling) => spelling.match_key);
  const toFind = wellKnown.find((spelling) => isCorrectedFromSlip(spelling, underInitials, wellKnownKeys));
  if (!toFind) throw new Error(`No name under ${initials} whose slip the server corrects`);
  const bestKnownOther = wellKnown.find((spelling) => spelling.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, misspelt: toFind.name + slipLetter(toFind), bestKnownOther: bestKnownOther.name };
}

/** A letter typed twice at the end of a name: the slip the test makes. */
const slipLetter = (spelling: SeededSpelling) => spelling.match_key.at(-1)!;

/**
 * Whether `spelling` is how its name is written and the name it counts as, and the name typed with one letter too many
 * spells nothing and is corrected to it alone.
 */
function isCorrectedFromSlip(spelling: SeededSpelling, underInitials: SeededSpelling[], wellKnownKeys: string[]): boolean {
  if (matchKey(spelling.name) !== spelling.match_key) return false;
  const spelt = underInitials.filter((other) => other.match_key === spelling.match_key).sort((a, b) => b.name_fame - a.name_fame || a.name_id - b.name_id);
  if (spelt[0]!.name_id !== spelling.name_id) return false;
  const slipKey = spelling.match_key + slipLetter(spelling);
  if (underInitials.some((other) => other.match_key === slipKey)) return false;
  return canBeMisspelt(slipKey) && nearCertainSpelling(slipKey, wellKnownKeys) === spelling.match_key;
}

/** Letters no name is spelt with. */
const NOT_A_NAME = "Zq Xvkjqwzp";

test("Solo: a timed game on random initials, then the reveal and a report from it", async ({ baseURL, newContext, shot }) => {
  const spellings = await readPlayableSpellings();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "60" }).click();
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  const { toFind, misspelt, bestKnownOther } = pickNames(spellings, initials);
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  const newestEntry = page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first();
  const announcement = page.getByRole("main").getByRole("status");

  // One letter too many: a slip the server corrects, and Enter again accepts.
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
