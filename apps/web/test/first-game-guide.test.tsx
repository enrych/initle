// @vitest-environment happy-dom
// The guide before a device's first game (#327): three slides over the Daily's start screen, shown once, closable at
// any slide, never starting the Daily unless its own Start is pressed; the game playing itself on the example's
// initials (with reduced motion: game-demo-still.test.tsx).
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDailySeconds, loadDailyToday, startDailyGame } from "../src/features/daily/daily-api";
import { DailyPage } from "../src/features/daily/Daily";
import { GAME_RULE_IN_FULL, NAME_KINDS } from "../src/shared/game/example";
import { DEMO_ENTRIES, DEMO_LENGTH_MS, GameDemo, demoFrameAt } from "../src/shared/game/GameDemo";

vi.mock("../src/features/daily/daily-api", () => ({
  loadDailyToday: vi.fn(),
  loadDailySeconds: vi.fn(),
  startDailyGame: vi.fn(),
  checkDailyEntry: vi.fn(),
  loadEndedDailyGame: vi.fn(),
}));
vi.mock("../src/features/account", () => ({ AccountButton: () => null }));

const NOT_STARTED = { status: "not_started", day: 60, seconds: 120 } as const;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  localStorage.clear();
  vi.mocked(loadDailyToday).mockResolvedValue(NOT_STARTED);
  vi.mocked(loadDailySeconds).mockResolvedValue(NOT_STARTED.seconds);
  vi.mocked(startDailyGame).mockReset().mockResolvedValue(NOT_STARTED);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const guide = () => container.querySelector('[role="dialog"]');
/** A button of the guide, by its text or its label. */
const guideButton = (name: string) => [...guide()!.querySelectorAll("button")].find((button) => button.textContent === name || button.getAttribute("aria-label") === name);
const click = (name: string) => act(async () => guideButton(name)!.click());

async function openDaily() {
  const router = createMemoryRouter([{ path: "/daily", element: <DailyPage /> }], { initialEntries: ["/daily"] });
  await act(async () => root.render(<RouterProvider router={router} />));
}

describe("the guide on the Daily's start screen", () => {
  it("opens on this device's first visit, over the start screen, without starting the Daily", async () => {
    await openDaily();
    expect(guide()?.getAttribute("aria-label")).toBe("How to play");
    expect(startDailyGame).not.toHaveBeenCalled();
  });

  it("states the game's rule under the game playing itself, then leads what counts with the kinds of names", async () => {
    await openDaily();
    expect(guide()?.textContent).toContain(GAME_RULE_IN_FULL);
    await click("Next");
    const kinds = [...guide()!.querySelectorAll('ul[aria-label="Names that count"] li')].map((chip) => chip.textContent);
    expect(kinds).toEqual(Object.values(NAME_KINDS).map(({ emoji, label }) => `${emoji}${label}`));
  });

  it("closes at any slide with ✕, starts nothing, and isn't shown again on this device", async () => {
    await openDaily();
    await click("Next");
    expect(guide()?.getAttribute("aria-label")).toBe("What counts");
    await click("Close");
    expect(guide()).toBeNull();
    expect(startDailyGame).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(container);
    await openDaily();
    expect(guide()).toBeNull();
  });

  it("tells the Daily's length from the server on its last slide, whose Start starts the Daily", async () => {
    await openDaily();
    await click("Next");
    await click("Next");
    expect(guide()?.getAttribute("aria-label")).toBe("Every day");
    expect(guide()?.textContent).toContain("one go of 120 seconds");
    await click("Start");
    expect(guide()).toBeNull();
    expect(startDailyGame).toHaveBeenCalledTimes(1);
  });
});

describe("the game playing itself", () => {
  it("types the example's names in, and lists each with what became of it, the one that doesn't count last", () => {
    expect(demoFrameAt(0)).toEqual({ typed: "", listed: 0 });
    const typingFrames = Array.from({ length: DEMO_LENGTH_MS / 50 }, (_, tick) => demoFrameAt(tick * 50));
    expect(typingFrames.map((frame) => frame.typed)).toContain("Game of");
    expect(demoFrameAt(DEMO_LENGTH_MS)).toEqual({ typed: "", listed: DEMO_ENTRIES.length });
    expect(DEMO_ENTRIES.map((entry) => entry.result)).toEqual(["accepted", "accepted", "not_counted"]);
  });

  it("tells a screen reader the whole example at once", async () => {
    await act(async () => root.render(<GameDemo />));
    expect(container.querySelector("figcaption")?.textContent).toBe(
      "Example: the initials G O T. Game of Thrones (Shows): found. Ghost of Tsushima (Games): found. Glass of tea: not counted, not a name.",
    );
  });
});
