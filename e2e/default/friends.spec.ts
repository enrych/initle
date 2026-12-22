// Friends and leaderboards in the browser: two players become friends through an invite link, one plays the Daily,
// both see it on their boards.
import type { Locator, Page } from "@playwright/test";
import { learnTodaysAnswer } from "../support/api";
import { PHONE } from "../support/devices";
import { expect, test } from "../support/fixtures";
import { storedMe } from "../support/storage";

const FIRST_GUESS = "nothing like it";
/** Bob's result: solved on the second guess of five. */
const BOB_SCORE = "2/5";

test("friends through an invite link, the Daily on both boards, hiding from global boards", async ({ baseURL, newContext, shot }) => {
  const alice = await (await newContext(PHONE)).newPage();
  const bob = await (await newContext(PHONE)).newPage();

  await alice.goto(`${baseURL}/friends`);
  await expect(alice.getByText("Your friend code")).toBeVisible();
  const aliceMe = (await storedMe(alice))!;
  await shot(alice, "friends-1-alice-empty");

  await acceptInviteLink(bob, `${baseURL}/f/${aliceMe.id}`, shot);
  const { answer } = await learnTodaysAnswer(baseURL!);
  await missThenSolve(bob, answer);
  await expect(bob.getByText("Friends today")).toBeVisible();
  await expect(bob.locator("li", { hasText: "(you)" }).first()).toContainText(BOB_SCORE);
  await expect(bob.getByText(aliceMe.name).first()).toBeVisible();
  await shot(bob, "friends-3-bob-result");

  // Other tests play today's Daily at the same time: find Bob on shared boards by his name, not by his score alone.
  const bobName = (await storedMe(bob))!.name;
  const bobOn = (rows: Locator) => rows.filter({ hasText: bobName }).filter({ hasText: BOB_SCORE });
  await alice.reload();
  await expect(alice.getByText("Today with friends")).toBeVisible();
  await expect(bobOn(alice.locator("li")).first()).toBeVisible();
  await showGlobalBoard(alice);
  await expect(bobOn(alice.locator("ol li")).first()).toBeVisible();
  await shot(alice, "friends-4-alice-global");

  await bob.goto(`${baseURL}/friends`);
  await bob.getByRole("radio", { name: "Global" }).click();
  await bob.getByRole("switch", { name: "Show me on global boards" }).click();
  // The switch turns off once the server has saved it.
  await expect(bob.getByRole("switch", { name: "Show me on global boards", checked: false })).toBeVisible();
  await alice.reload();
  await showGlobalBoard(alice);
  await expect(bobOn(alice.locator("ol li"))).toHaveCount(0);
});

async function acceptInviteLink(page: Page, link: string, shot: (page: Page, name: string) => Promise<void>) {
  await page.goto(link);
  await expect(page.getByText("wants to be friends")).toBeVisible();
  await shot(page, "friends-2-bob-invite");
  await page.getByRole("button", { name: /Add friend/ }).click();
  await page.waitForURL(/\/daily/);
}

/** A wrong guess, then the answer typed while the wrong guess is still in flight: the typed text must survive the
 * reply and be submittable. */
async function missThenSolve(page: Page, answer: string) {
  const guess = page.getByPlaceholder("Your guess");
  const firstGuessReply = await holdFirstGuessReply(page);
  await guess.fill(FIRST_GUESS);
  await guess.press("Enter");
  await firstGuessReply.sent;
  await guess.fill(answer);
  firstGuessReply.release();
  await expect(page.getByRole("list", { name: "Your guesses" }).getByText(FIRST_GUESS)).toBeVisible();
  await expect(guess).toHaveValue(answer);
  await guess.press("Enter");
}

/** Holds the page's first Daily guess until `release`; `sent` resolves once it is on its way. */
async function holdFirstGuessReply(page: Page) {
  let release!: () => void;
  let markSent!: () => void;
  const released = new Promise<void>((done) => (release = done));
  const sent = new Promise<void>((done) => (markSent = done));
  let held = false;
  await page.route("**/api/daily/guess", async (route) => {
    if (!held) {
      held = true;
      markSent();
      await released;
    }
    await route.fallback();
  });
  return { sent, release };
}

async function showGlobalBoard(page: Page) {
  await page.getByRole("radio", { name: "Global" }).click();
  await expect(page.getByText("Longest streaks")).toBeVisible();
}
