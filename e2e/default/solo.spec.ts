// Solo practice (#194): pick a length, play random initials from the dev seed against the clock (a correction
// accepted with Enter, a name typed again, a non-name), then the reveal (what kind of thing was named, the names) and
// a report from it, from a name's details. Picking the levels (#339): a game on easy initials, and the pick kept for
// the next visit. The stuck hint (#351), as every mode's play screen shows it. The test Workers' game timers run TIME_SCALE times faster, so the 60 s game lasts 12.
// What the review queue keeps of the game is tested on the server (apps/server/test/solo.test.ts).
import { classCountLabel } from "../../apps/web/src/shared/play/entity-class-labels";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { NOT_A_NAME, isAtLevel, labelsTypedAsShown, pickNames, readPlayableAliases } from "../support/seeded-names";

/** Longer than the sped-up game, with room for a busy machine. */
const GAME_OVER_TIMEOUT_MS = 40_000;

test("Solo: a timed game on random initials, then the reveal and a report from it", async ({ baseURL, newContext, shot }) => {
  const aliases = await readPlayableAliases();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "60" }).click();
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  const { toFind, toFindClass, misspelt, bestKnownOther } = pickNames(aliases, initials);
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
  await expect(yourNames.getByRole("listitem")).toHaveText([toFind], { timeout: GAME_OVER_TIMEOUT_MS });
  await expect(page.getByText("1 name", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "What you named" })).toHaveText(classCountLabel(toFindClass, 1));
  // Names other games here found come first (#343), and other tests may have played these initials: the best known
  // is listed, not always first.
  const bestKnownMissed = page.getByRole("region", { name: "Famous ones you missed" }).getByRole("listitem").filter({ hasText: bestKnownOther });
  await expect(bestKnownMissed).toHaveText(bestKnownOther);
  // The count and the missed names fit a phone's screen, with no scrolling.
  await expect(page.getByText("1 name", { exact: true })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Famous ones you missed" })).toBeInViewport();
  await shot(page, "solo-reveal-names", 600);
  // A found name's report is in its details.
  await yourNames.getByRole("button", { name: `Details: ${toFind}`, exact: true }).click();
  await expect(yourNames.getByRole("button", { name: `Shouldn't count: ${toFind}` })).toBeEnabled();
  // Its details open from the server when tapped: the dev seed knows only its name and its Wikidata item so far.
  await bestKnownMissed.getByRole("button", { name: `Details: ${bestKnownOther}`, exact: true }).click();
  await expect(bestKnownMissed.getByRole("button", { name: `Details: ${bestKnownOther}`, exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(bestKnownMissed.getByRole("link", { name: "Read on Wikipedia" })).toHaveAttribute("href", /^https:\/\/www\.wikidata\.org\/wiki\/Special:GoToLinkedPage\/enwiki\/Q\d+$/);
  const didNotCount = page.getByRole("region", { name: "Didn't count" });
  await expect(didNotCount.getByRole("listitem")).toHaveText([NOT_A_NAME]);
  await didNotCount.getByRole("button", { name: `Details: ${NOT_A_NAME}` }).click();
  await didNotCount.getByRole("button", { name: `Should count: ${NOT_A_NAME}` }).click();
  await expect(didNotCount.getByRole("button", { name: `Reported: ${NOT_A_NAME}` })).toBeDisabled();
  await shot(page, "solo-reveal", 600);

  await page.getByRole("button", { name: "Play again" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
});

test("Solo on the Easy level: a game on easy initials, and the pick kept for the next visit", async ({ baseURL, newContext, shot }) => {
  const aliases = await readPlayableAliases();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  const levels = page.getByRole("group", { name: "Levels" });
  await expect(levels.getByRole("checkbox", { checked: true })).toHaveText(["Easy", "Medium"]);
  await levels.getByRole("checkbox", { name: "Medium" }).click();
  await expect(levels.getByRole("checkbox", { name: "Easy" })).toBeDisabled();
  await shot(page, "solo-levels");
  await page.getByRole("button", { name: "Start" }).click();

  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  expect(await isAtLevel(initials, "easy"), initials).toBe(true);
  const [label] = labelsTypedAsShown(aliases, initials);
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  await input.fill(label!);
  await input.press("Enter");
  await expect(page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first()).toHaveText(`${label}✓`);

  await page.goto(`${baseURL}/solo`);
  await expect(levels.getByRole("checkbox", { checked: true })).toHaveText(["Easy"]);
});

test("Solo: End game goes straight to the reveal; leaving a game and coming back starts a new one", async ({ baseURL, newContext, shot }) => {
  const aliases = await readPlayableAliases();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "120" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");
  const [label] = labelsTypedAsShown(aliases, initials);
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  await input.fill(label!);
  await input.press("Enter");
  await expect(page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first()).toHaveText(`${label}✓`);
  await shot(page, "solo-end-game", 300);

  // Long before the 120 s game (24 s here) would end by its clock.
  await page.getByRole("button", { name: "End game" }).click();
  await expect(page.getByRole("region", { name: "Your names" }).getByRole("listitem")).toHaveText([label!]);
  await expect(page.getByText("1 name", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Famous ones you missed" }).getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "End game" })).toHaveCount(0);

  await page.getByRole("button", { name: "Play again" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "End game" })).toBeVisible();
  await page.goBack();
  await page.goForward();
  await expect(page.getByRole("button", { name: "Start" }), "back on Solo: a new game to start, nothing stuck").toBeVisible();
});

test("Solo: stuck with nothing counted, the kinds of names that fit appear, and go once a name counts", async ({ baseURL, newContext, shot }) => {
  const aliases = await readPlayableAliases();
  const page = await (await newContext(PHONE)).newPage();
  await page.goto(`${baseURL}/solo`);
  await page.getByRole("radio", { name: "120" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  const board = page.getByRole("img", { name: /^[A-Z]( [A-Z])*$/ });
  const initials = (await board.getAttribute("aria-label"))!.replaceAll(" ", "");

  // 30 s into the game: 6 s here.
  const hint = page.getByText(/Stuck\? Try /);
  await expect(hint).toBeHidden();
  await expect(hint).toBeVisible({ timeout: 15_000 });
  const shown = (await hint.textContent())!;
  for (const { alias } of aliases.filter((name) => name.initials === initials)) expect(shown, "names no answer").not.toContain(alias);
  await shot(page, "stuck-hint", 300);

  const [label] = labelsTypedAsShown(aliases, initials);
  const input = page.getByRole("textbox", { name: `A name that fits ${initials.split("").join(" ")}` });
  await input.fill(label!);
  await input.press("Enter");
  await expect(page.getByRole("list", { name: "Your entries" }).getByRole("listitem").first()).toHaveText(`${label}✓`);
  await expect(hint).toBeHidden();
});
