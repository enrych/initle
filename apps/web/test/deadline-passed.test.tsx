// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeadlinePassed } from "../src/shared/time/time";

const NOW = Date.parse("2026-12-27T10:00:00.000Z");
const DEADLINE = NOW + 60_000;

let container: HTMLElement;
let root: Root;

function Deadline({ offset }: { offset: number }) {
  return <p>{useDeadlinePassed(DEADLINE, offset) ? "passed" : "running"}</p>;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

const show = (offset = 0) => act(() => root.render(<Deadline offset={offset} />));

describe("useDeadlinePassed", () => {
  it("turns when the deadline passes, by the server's clock", () => {
    show(10_000);
    expect(container.textContent).toBe("running");
    act(() => vi.advanceTimersByTime(50_000));
    expect(container.textContent).toBe("passed");
  });

  it("checks again when the page is shown, since a hidden page's timer can fire late", () => {
    show();
    vi.setSystemTime(DEADLINE);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(container.textContent).toBe("passed");
  });
});
