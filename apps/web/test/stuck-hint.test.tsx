// @vitest-environment happy-dom
// The hint a player with nothing counted is shown a while into a round (#351), in the Daily, Solo and rooms: the kinds
// of names that fit, never a name, gone once something counts.
import type { StuckHint } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StuckHintLine } from "../src/shared/play/StuckHint";

const NOW = Date.parse("2027-01-02T10:00:00.000Z");
const ROUND_MS = 60_000;
const DEADLINE = NOW + ROUND_MS;
/** Shown 30 s into the round: with 30 s left. */
const HINT: StuckHint = { entityClasses: ["film", "person", "brand"], shownWithMsLeft: 30_000 };
const SHOWN = "Stuck? Try films, people, or brands.";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function showHint({ hint = HINT, deadline = DEADLINE as number | null, found = 0, clockOffset = 0 } = {}) {
  act(() => root.render(<StuckHintLine hint={hint} deadline={deadline} clockOffset={clockOffset} found={found} />));
}

const shown = () => container.textContent?.replace(/💡\s*/, "").trim() ?? "";
const passMs = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("the stuck hint", () => {
  it("appears once the round is as far in as the hint says, with nothing counted", () => {
    showHint();
    passMs(30_000 - 1);
    expect(shown()).toBe("");
    passMs(1);
    expect(shown()).toBe(SHOWN);
  });

  it("is read out to a screen reader when it appears", () => {
    showHint();
    passMs(30_000);
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toContain(SHOWN);
  });

  it("appears at once for a game picked up past its time, on the server's clock", () => {
    showHint({ clockOffset: 31_000 });
    expect(shown()).toBe(SHOWN);
  });

  it("never appears once something has counted", () => {
    showHint({ found: 1 });
    passMs(ROUND_MS);
    expect(shown()).toBe("");
  });

  it("goes for the rest of the round once something counts", () => {
    showHint();
    passMs(30_000);
    expect(shown()).toBe(SHOWN);
    showHint({ found: 1 });
    expect(shown()).toBe("");
  });

  it("waits while a room's round is paused", () => {
    showHint({ deadline: null });
    passMs(ROUND_MS);
    expect(shown()).toBe("");
  });

  it("names each kind once, and a class the app has no words for as things", () => {
    showHint({ hint: { entityClasses: ["tv series", "a new class", "another new class"], shownWithMsLeft: ROUND_MS } });
    expect(shown()).toBe("Stuck? Try TV series or things.");
  });

  it("is nothing for a round without one, or one whose answers have no kind", () => {
    showHint({ hint: { entityClasses: [], shownWithMsLeft: ROUND_MS } });
    expect(container.innerHTML).toBe("");
    act(() => root.render(<StuckHintLine hint={null} deadline={DEADLINE} clockOffset={0} found={0} />));
    expect(container.innerHTML).toBe("");
  });
});
