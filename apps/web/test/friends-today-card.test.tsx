// @vitest-environment happy-dom
// How my friends did today, on the Daily's reveal (#350): counts and streaks, most first, with me in my place and
// friends who haven't played as not yet; without friends, a line to add some.
import type { FriendRow, Me } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FriendsTodayCard } from "../src/features/friends";
import { social } from "../src/features/friends/social";

vi.mock("../src/features/friends/social", async (original) => ({
  ...(await original<typeof import("../src/features/friends/social")>()),
  social: { friends: vi.fn() },
}));
vi.mock("../src/shared/player/player", async (original) => ({
  ...(await original<typeof import("../src/shared/player/player")>()),
  ensureProfile: vi.fn(async () => ({}) as Me),
}));

const row = (name: string, score: number | null, streak = 0, me = false): FriendRow => ({ id: name, name, photoUrl: null, me, lastSeen: 0, streak, best: streak, score });

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function showCard(players: FriendRow[]) {
  vi.mocked(social.friends).mockResolvedValue({ players });
  act(() =>
    root.render(
      <MemoryRouter>
        <FriendsTodayCard />
      </MemoryRouter>,
    ),
  );
  await act(async () => {});
}

/** Each row as read: its place, the avatar's initial, the name, the streak and the count. */
const listedRows = () => [...container.querySelectorAll("li")].map((li) => li.textContent);

describe("your friends today", () => {
  it("lists each friend's count and streak, most first, with me in my place", async () => {
    await showCard([row("Cy", 2), row("Me", 5, 3, true), row("Ana", 9, 12)]);
    expect(container.querySelector("h2")?.textContent).toBe("Your friends today");
    expect(listedRows()).toEqual(["1AAna🔥 12-day streak9 names", "2MMe (you)🔥 3-day streak5 names", "3CCy2 names"]);
  });

  it("lists a friend who hasn't played yet as not yet, after those who have, with no place", async () => {
    await showCard([row("Bo", null, 4), row("Me", 1, 1, true)]);
    expect(listedRows()).toEqual(["1MMe (you)🔥 1-day streak1 name", "BBo🔥 4-day streakNot yet"]);
  });

  it("without friends, says so in one line with a link to add some", async () => {
    await showCard([row("Me", 5, 1, true)]);
    expect(container.querySelector("li")).toBeNull();
    const invite = container.querySelector("p");
    expect(invite?.textContent).toBe("No friends yet. Add friends →");
    expect(invite?.querySelector("a")?.getAttribute("href")).toBe("/friends");
  });
});
