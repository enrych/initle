// @vitest-environment happy-dom
// Home at a glance (#300, #307): the top bar (the player's initials, opening their name; the leaderboards) and the ways in
// (the Daily, Solo, playing with friends).
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "../src/features/home/Home";
import { api } from "../src/shared/api/api";
import { GAME_EXAMPLE, GAME_RULE, NAME_KINDS } from "../src/shared/game/example";
import { IDENTITY_KEY, getIdentity } from "../src/shared/player/identity";
import { toast } from "../src/shared/ui/Toasts";

vi.mock("../src/shared/api/api", () => ({ api: { roomStatus: vi.fn() } }));
vi.mock("../src/shared/ui/Toasts", () => ({ toast: vi.fn() }));
vi.mock("../src/shared/build/app-version", () => ({ APP_VERSION: "test" }));

const TOKEN = "a-device-token-of-its-own";
const ROOM = "BCDF";

let container: HTMLElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  localStorage.clear();
  vi.mocked(api.roomStatus).mockReset();
  vi.mocked(toast).mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

function showHome(name: string) {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ token: TOKEN, name }));
  router = createMemoryRouter([{ path: "*", element: <Home /> }]);
  act(() => root.render(<RouterProvider router={router} />));
}

const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
/** An element's text as a screen reader reads it: without the parts hidden from it (the ways in's icons). */
function readText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("[aria-hidden]").forEach((hidden) => hidden.remove());
  return copy.textContent!;
}
const link = (name: string | RegExp) => [...container.querySelectorAll("a")].find((a) => (typeof name === "string" ? a.getAttribute("aria-label") === name : name.test(readText(a))))!;
const path = () => router.state.location.pathname;
const settle = () => act(async () => {});

function type(input: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Home's top bar", () => {
  it("shows the player's initials on the avatar, which signs a guest in", () => {
    showHome("Ana Lima");
    expect(button("Sign in").textContent).toBe("AL");
  });

  it("opens the player's name from the avatar and saves a new one on this device", async () => {
    showHome("Ana Lima");
    act(() => button("Sign in").click());
    const name = document.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="Your name"]')!;
    expect(name.value).toBe("Ana Lima");
    type(name, "Bo Diaz");
    act(() => button("Save").click());
    await settle();
    expect(getIdentity().name).toBe("Bo Diaz");
    expect(toast).toHaveBeenCalledWith("Saved", "good");
  });

  it("links to friends and leaderboards", () => {
    showHome("Ana Lima");
    expect(link("Friends & leaderboards").getAttribute("href")).toBe("/friends");
  });

  it("holds no name field on the page itself", () => {
    showHome("Ana Lima");
    expect(container.querySelector('input[aria-label="Your name"]')).toBeNull();
  });
});

describe("Home's ways in", () => {
  it("states the rule and the example", () => {
    showHome("Ana Lima");
    expect(container.querySelector("h1")!.textContent).toBe(GAME_RULE);
    const names = [...container.querySelectorAll("figure li")].map(readText);
    expect(names).toEqual(GAME_EXAMPLE.names.map(({ text }) => text));
  });

  it("shows the kinds of names that count under the example", () => {
    showHome("Ana Lima");
    const kinds = [...container.querySelectorAll('ul[aria-label="Names that count"] li')].map(readText);
    expect(kinds).toEqual(Object.values(NAME_KINDS).map(({ label }) => label));
  });

  it("shows when the next Daily's initials come, under the Daily", () => {
    showHome("Ana Lima");
    expect(container.querySelector('[data-testid="daily-reset"]')!.textContent).toMatch(/^New initials at midnight/);
  });

  it("leads with today's Daily, then Solo, then Play with friends, and nothing more", () => {
    showHome("Ana Lima");
    expect(link(/^Play today's Daily/).getAttribute("href")).toBe("/daily");
    expect(link(/^Solo/).getAttribute("href")).toBe("/solo");
    expect(link(/^Play with friends/).getAttribute("href")).toBe("/play");
    expect(button("Create a room")).toBeUndefined();
    expect(container.textContent).not.toContain("Rooms");
  });

});
