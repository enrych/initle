// @vitest-environment happy-dom
// The hint a player with nothing counted is shown a while into a round (#351), in the Daily, Solo and rooms: the kinds
// of names that fit, never a name, gone once something counts. The page asks for it only once it is due (#359).
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/shared/api/api";
import { ApiError } from "../src/shared/api/http";
import { StuckHintLine } from "../src/shared/play/StuckHint";

vi.mock("../src/shared/api/api", () => ({ api: { stuckHint: vi.fn() } }));

const NOW = Date.parse("2027-01-02T10:00:00.000Z");
const ROUND_MS = 60_000;
const DEADLINE = NOW + ROUND_MS;
const INITIALS = "FK";
/** Shown 30 s into the round: with 30 s left. */
const SHOWN_WITH_MS_LEFT = 30_000;
const ENTITY_CLASSES = ["film", "person", "brand"];
const SHOWN = "Stuck? Try films, people, or brands.";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  vi.mocked(api.stuckHint).mockReset().mockResolvedValue({ entityClasses: ENTITY_CLASSES });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

type Shown = { initials?: string; shownWithMsLeft?: number | null; deadline?: number | null; found?: number; clockOffset?: number };

async function showHint({ initials = INITIALS, shownWithMsLeft = SHOWN_WITH_MS_LEFT, deadline = DEADLINE, found = 0, clockOffset = 0 }: Shown = {}) {
  await act(async () => root.render(<StuckHintLine initials={initials} shownWithMsLeft={shownWithMsLeft} deadline={deadline} clockOffset={clockOffset} found={found} />));
}

const shown = () => container.textContent?.replace(/💡\s*/, "").trim() ?? "";
const passMs = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe("the stuck hint", () => {
  it("is asked for and appears once the round is as far in as the start said, with nothing counted", async () => {
    await showHint();
    await passMs(SHOWN_WITH_MS_LEFT - 1);
    expect(api.stuckHint).not.toHaveBeenCalled();
    expect(shown()).toBe("");
    await passMs(1);
    expect(api.stuckHint).toHaveBeenCalledExactlyOnceWith(INITIALS);
    expect(shown()).toBe(SHOWN);
  });

  it("is read out to a screen reader when it appears", async () => {
    await showHint();
    await passMs(SHOWN_WITH_MS_LEFT);
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toContain(SHOWN);
  });

  it("appears at once for a game picked up past its time, on the server's clock", async () => {
    await showHint({ clockOffset: 31_000 });
    expect(shown()).toBe(SHOWN);
  });

  it("is never asked for once something has counted", async () => {
    await showHint({ found: 1 });
    await passMs(ROUND_MS);
    expect(api.stuckHint).not.toHaveBeenCalled();
    expect(shown()).toBe("");
  });

  it("goes for the rest of the round once something counts", async () => {
    await showHint();
    await passMs(SHOWN_WITH_MS_LEFT);
    expect(shown()).toBe(SHOWN);
    await showHint({ found: 1 });
    expect(shown()).toBe("");
  });

  it("waits while a room's round is paused", async () => {
    await showHint({ deadline: null });
    await passMs(ROUND_MS);
    expect(api.stuckHint).not.toHaveBeenCalled();
    expect(shown()).toBe("");
  });

  it("is a new round's own: the last round's classes are never shown under new initials", async () => {
    await showHint({ shownWithMsLeft: ROUND_MS });
    expect(shown()).toBe(SHOWN);
    vi.mocked(api.stuckHint).mockReturnValue(new Promise(() => {}));
    await showHint({ initials: "BB", shownWithMsLeft: ROUND_MS });
    expect(api.stuckHint).toHaveBeenLastCalledWith("BB");
    expect(shown()).toBe("");
  });

  it("is none when it can't be loaded: the round plays on without it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(api.stuckHint).mockRejectedValue(new ApiError("D1 DB is overloaded.", 500));
    await showHint({ shownWithMsLeft: ROUND_MS });
    expect(container.innerHTML).toBe('<p aria-live="polite" class="text-center text-sm font-bold text-muted"></p>');
    expect(warn).toHaveBeenCalledOnce();
  });

  it("names each kind once, and a class the app has no words for as things", async () => {
    vi.mocked(api.stuckHint).mockResolvedValue({ entityClasses: ["tv series", "a new class", "another new class"] });
    await showHint({ shownWithMsLeft: ROUND_MS });
    expect(shown()).toBe("Stuck? Try TV series or things.");
  });

  it("is nothing for a room game started before rounds said when it is due, or a round whose answers have no kind", async () => {
    await showHint({ shownWithMsLeft: null });
    expect(container.innerHTML).toBe("");
    vi.mocked(api.stuckHint).mockResolvedValue({ entityClasses: [] });
    await showHint({ shownWithMsLeft: ROUND_MS });
    expect(shown()).toBe("");
  });
});
