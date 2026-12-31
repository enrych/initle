// @vitest-environment happy-dom
// A friend's invite link (#301): the friend and one Add friend, no name field, and a line under it saying who adds them.
import type { AccountStatus, Profile } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAccount } from "../src/features/account/auth";
import { FriendInvitePage } from "../src/features/friends/Friends";
import { social } from "../src/features/friends/social";
import { IDENTITY_KEY } from "../src/shared/player/identity";

vi.mock("../src/shared/build/app-version", () => ({ APP_VERSION: "test" }));
vi.mock("../src/features/friends/social", async (original) => ({
  ...(await original<typeof import("../src/features/friends/social")>()),
  social: { profile: vi.fn(), addFriend: vi.fn() },
}));
vi.mock("../src/features/account/auth", async (original) => ({
  ...(await original<typeof import("../src/features/account/auth")>()),
  useAccount: vi.fn(),
}));

const FRIEND: Profile = { id: "ADA234", name: "Ada Lovelace", photoUrl: null, streak: 4, best: 4 };
const GUEST: AccountStatus = { providers: [], available: ["google"] };
const SIGNED_IN: AccountStatus = { providers: ["google"], available: ["google"] };

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ token: "a-device-token-of-its-own", name: "Bo Diaz" }));
  vi.mocked(social.profile).mockResolvedValue(FRIEND);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
});

async function openInvite(account: AccountStatus) {
  vi.mocked(useAccount).mockReturnValue(account);
  const router = createMemoryRouter([{ path: "/f/:code", element: <FriendInvitePage /> }], { initialEntries: [`/f/${FRIEND.id}`] });
  act(() => root.render(<RouterProvider router={router} />));
  await act(async () => {});
}

const buttonNamed = (name: string) => [...container.querySelectorAll("button")].find((button) => button.textContent === name);

describe("a friend's invite", () => {
  it("shows the friend and Add friend, with no name field", async () => {
    await openInvite(GUEST);
    expect(container.textContent).toContain(`${FRIEND.name} wants to be friends`);
    expect(buttonNamed("Add friend")).toBeDefined();
    expect(container.querySelector("input")).toBeNull();
  });

  it("says a guest adds the friend as their guest player, and offers Sign in", async () => {
    await openInvite(GUEST);
    expect(container.textContent).toContain("Playing as Bo Diaz (guest) · Sign in");
    expect(buttonNamed("Sign in")).toBeDefined();
  });

  it("says a signed-in player adds the friend as themselves", async () => {
    await openInvite(SIGNED_IN);
    expect(container.textContent).toContain("Signed in as Bo Diaz");
    expect(buttonNamed("Sign in")).toBeUndefined();
  });
});
