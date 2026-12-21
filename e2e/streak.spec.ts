// The Daily streak belongs to the player on the server, signed in or not: every visitor has a server player from their
// first visit, so a guest's solve counts, and any device holding that player shows the same streak.
import { type Page } from "@playwright/test";
import { assert, storedToken, test, todaysAnswer } from "./fixtures";

const phone = { viewport: { width: 390, height: 844 } };
const streakBadge = (page: Page) => page.getByText(/^🔥 \d+$/);
const statValue = (page: Page, label: string) => page.getByText(label, { exact: true }).locator("xpath=preceding-sibling::div");

test("a guest's Daily solve counts on the server, and another device of the same player shows the same streak", async ({ baseURL, newContext }) => {
  const BASE = baseURL!;
  const answer = await todaysAnswer(BASE);

  // Device A: a guest (never signed in) solves today's Daily.
  const a = await (await newContext(phone)).newPage();
  await a.goto(`${BASE}/`);
  await a.getByRole("button", { name: "Sign in" }).waitFor({ timeout: 15000 });
  await a.goto(`${BASE}/daily`);
  await a.getByPlaceholder("Your guess").fill(answer);
  await a.getByPlaceholder("Your guess").press("Enter");
  await a.getByText("Solved in 1!").waitFor({ timeout: 15000 });
  assert((await statValue(a, "Streak").textContent()) === "1", "the Daily doesn't show the guest's streak of 1");
  await a.goto(`${BASE}/`);
  await streakBadge(a).waitFor({ timeout: 15000 });
  assert((await streakBadge(a).textContent()) === "🔥 1", "Home doesn't show the guest's streak of 1");

  // Device B: a new device holding the same player (as after signing in there). Nothing of A's is on it but the token.
  const token = await storedToken(a);
  const bContext = await newContext(phone);
  await bContext.addInitScript((t) => {
    if (!localStorage.getItem("initle:identity")) localStorage.setItem("initle:identity", JSON.stringify({ token: t, name: "", avatar: "🦊" }));
  }, token);
  const b = await bContext.newPage();
  await b.goto(`${BASE}/`);
  await streakBadge(b).waitFor({ timeout: 15000 });
  assert((await streakBadge(b).textContent()) === "🔥 1", "device B doesn't show the player's streak");
  await b.getByText("Done today. See you tomorrow!").waitFor();
  await b.goto(`${BASE}/daily`);
  await b.getByText("Solved in 1!").waitFor({ timeout: 15000 });
  assert((await statValue(b, "Streak").textContent()) === "1", "device B's Daily doesn't show the player's streak");
  assert((await statValue(b, "Played").textContent()) === "1", "device B's Daily doesn't show the player's games");
});
