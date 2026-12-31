// @vitest-environment happy-dom
// How a game lists a found name while it is played, in the Daily, Solo and rooms (#283): as the alias that fits the
// initials, the way the reveal lists it, never its entity's label.
import type { EntryResult } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundEntry, PlayState } from "../src/shared/play/play-session";
import { PlayScreen } from "../src/shared/play/PlayScreen";

vi.mock("../src/shared/effects/sound", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));

const KENNEDY = { entityId: 1, label: "John F. Kennedy", alias: "Fitzgerald Kennedy", entityClass: "person" };
const FOUND: FoundEntry = { text: "fitzgerald kennedy", result: "accepted", receipt: "r", ...KENNEDY };
const ALREADY_FOUND: EntryResult = { result: "already_found", ...KENNEDY };

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function showPlay(play: Partial<PlayState>) {
  const state: PlayState = { text: "", isChecking: false, correction: null, entries: [], latestAnswer: null, ...play };
  act(() => root.render(<PlayScreen initials="FK" header={null} play={state} onType={() => {}} onSubmit={() => {}} />));
}

const listedNames = () => [...container.querySelectorAll('ol[aria-label="Your entries"] li')].map((row) => row.firstElementChild!.textContent);
const announcement = () => container.querySelector('[role="status"]')!.textContent;

describe("a name found while the game is played", () => {
  it("is listed as the alias that fits the initials, not its entity's label", () => {
    showPlay({ entries: [FOUND] });
    expect(listedNames()).toEqual(["Fitzgerald Kennedy"]);
    expect(container.textContent).not.toContain("John F. Kennedy");
  });

  it("is announced by that alias", () => {
    showPlay({ latestAnswer: { sent: "fitzgerald kennedy", answer: FOUND } });
    expect(announcement()).toBe("Fitzgerald Kennedy: found");
  });

  it("is announced by that alias when it was already found", () => {
    showPlay({ latestAnswer: { sent: "fitzgerald kennedy", answer: ALREADY_FOUND } });
    expect(announcement()).toBe("Fitzgerald Kennedy: already found");
  });
});
