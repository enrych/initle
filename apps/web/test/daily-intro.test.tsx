// @vitest-environment happy-dom
// The Daily's start screen (#322): its ⏱ chip is the length the server says a game started now would last, which the
// owner sets per difficulty.
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadDailyToday } from "../src/features/daily/daily-api";
import { DailyPage } from "../src/features/daily/Daily";
import { GUIDE_SEEN_KEY } from "../src/shared/game/first-game-guide";

vi.mock("../src/features/daily/daily-api", () => ({ loadDailyToday: vi.fn(), loadDailySeconds: vi.fn(), startDailyGame: vi.fn(), checkDailyEntry: vi.fn(), loadEndedDailyGame: vi.fn() }));
vi.mock("../src/features/account", () => ({ AccountButton: () => null }));

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  localStorage.setItem(GUIDE_SEEN_KEY, "true");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("shows the Daily's length from the server: a hard day's 120 s", async () => {
  vi.mocked(loadDailyToday).mockResolvedValue({ status: "not_started", day: 60, seconds: 120 });
  const router = createMemoryRouter([{ path: "/daily", element: <DailyPage /> }], { initialEntries: ["/daily"] });
  await act(async () => root.render(<RouterProvider router={router} />));
  const chips = [...container.querySelectorAll('[aria-label="The Daily"] li')].map((chip) => chip.textContent);
  expect(chips).toEqual(["⏱️120 s", "🎯1 go", "🌍Same for everyone"]);
});
