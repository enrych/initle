// Friends and leaderboards in the browser: two players become friends through an invite link, one plays the Daily,
// both see it on their boards.
import { assert, storedMe, test, todaysAnswer } from "./fixtures";

const phone = { viewport: { width: 390, height: 844 } };

test("friends through an invite link, the Daily on both boards, hiding from global boards", async ({ baseURL, newContext, shot }) => {
  const BASE = baseURL!;
  const alice = await (await newContext(phone)).newPage();
  const bob = await (await newContext(phone)).newPage();

  // Alice opens Friends and gets her code.
  await alice.goto(`${BASE}/friends`);
  await alice.getByText("Your friend code").waitFor({ timeout: 15000 });
  const aliceMe = await storedMe(alice);
  assert(aliceMe?.id, "Alice has no friend code");
  await shot(alice, "friends-1-alice-empty");

  // Bob opens Alice's invite link and accepts.
  await bob.goto(`${BASE}/f/${aliceMe.id}`);
  await bob.getByText("wants to be friends").waitFor({ timeout: 15000 });
  await shot(bob, "friends-2-bob-invite");
  await bob.getByRole("button", { name: /Add friend/ }).click();
  await bob.waitForURL(/\/daily/, { timeout: 15000 });

  // Bob misses once, then solves.
  const answer = await todaysAnswer(BASE);
  const guess = bob.getByPlaceholder("Your guess");
  // Hold the first guess's reply: text typed while it is in flight must survive the reply and be submittable.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let inFlight!: () => void;
  let sawFirst = false;
  const sawRequest = new Promise<void>((r) => (inFlight = r));
  await bob.route("**/api/daily/guess", async (route) => {
    if (!sawFirst) {
      sawFirst = true;
      inFlight();
      await held;
    }
    await route.fallback();
  });
  await guess.fill("nothing like it");
  await guess.press("Enter");
  await sawRequest;
  await guess.fill(answer);
  release();
  await bob.getByRole("list", { name: "Your guesses" }).getByText("nothing like it").waitFor({ timeout: 15000 });
  assert((await guess.inputValue()) === answer, "text typed while a guess was in flight was lost");
  await guess.press("Enter");
  await bob.getByText("Friends today").waitFor({ timeout: 15000 });
  const bobRow = await bob.locator("li", { hasText: "(you)" }).first().innerText();
  // Other tests play today's Daily at the same time: find Bob on shared boards by his name, not by "2/5" alone.
  const bobName = (await storedMe(bob))?.name;
  assert(bobName, "Bob has no name");
  const bobOn = (list: ReturnType<typeof alice.locator>) => list.filter({ hasText: bobName }).filter({ hasText: "2/5" });
  assert(bobRow.includes("2/5"), `Bob's own row should show 2/5, got: ${bobRow}`);
  assert(await bob.getByText(aliceMe.name).count(), "Alice missing from Bob's friends board");
  await shot(bob, "friends-3-bob-result");

  // Alice sees Bob's score on both boards.
  await alice.reload();
  await alice.getByText("Today with friends").waitFor({ timeout: 15000 });
  assert(await bobOn(alice.locator("li")).count(), "Bob's 2/5 missing from Alice's friends board");
  await alice.getByRole("radio", { name: "Global" }).click();
  await alice.getByText("Longest streaks").waitFor();
  assert(await bobOn(alice.locator("ol li")).count(), "Bob missing from the global board");
  await shot(alice, "friends-4-alice-global");

  // Hiding from global boards removes Bob there.
  await bob.goto(`${BASE}/friends`);
  await bob.getByRole("radio", { name: "Global" }).click();
  await bob.getByRole("switch", { name: "Show me on global boards" }).click();
  // The switch turns off once the server has saved it.
  await bob.getByRole("switch", { name: "Show me on global boards", checked: false }).waitFor({ timeout: 15000 });
  await alice.reload();
  await alice.getByRole("radio", { name: "Global" }).click();
  await alice.getByText("Longest streaks").waitFor();
  assert(!(await bobOn(alice.locator("ol li")).count()), "hidden player still on the global board");
});
