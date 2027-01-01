// @vitest-environment happy-dom
// Solo's difficulty levels (#339): the player picks any of them, at least one, the game starts on that pick, and the
// next visit starts from it.
import type { NewSoloGame } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoloPage } from "../src/features/solo/Solo";
import { startSoloGame } from "../src/features/solo/solo-api";

vi.mock("../src/features/solo/solo-api", () => ({ startSoloGame: vi.fn(), checkSoloEntry: vi.fn(), loadSoloReveal: vi.fn(), reportSoloEntry: vi.fn() }));
vi.mock("../src/shared/effects/sound", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));

const GAME: NewSoloGame = { token: "game-token", initials: "R", startedAt: 0, endsAt: 60_000, stuckHint: { entityClasses: ["person"], shownWithMsLeft: 30_000 } };

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  localStorage.clear();
  vi.mocked(startSoloGame).mockResolvedValue(GAME);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

async function openSolo() {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <SoloPage />
      </MemoryRouter>,
    ),
  );
}

async function reopenSolo() {
  act(() => root.unmount());
  root = createRoot(container);
  await openSolo();
}

const levelBoxes = () => [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Levels"] [role="checkbox"]')];
const levelBox = (label: string) => levelBoxes().find((box) => box.textContent === label)!;
const pickedLevels = () => levelBoxes().filter((box) => box.getAttribute("aria-checked") === "true").map((box) => box.textContent);
const toggle = (label: string) => act(async () => levelBox(label).click());
const start = () => act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Start")!.click());

describe("Solo's levels picker", () => {
  it("offers every level, Easy and Medium picked before the player's first pick", async () => {
    await openSolo();
    expect(levelBoxes().map((box) => box.textContent)).toEqual(["Easy", "Medium", "Hard", "Impossible"]);
    expect(pickedLevels()).toEqual(["Easy", "Medium"]);
    await start();
    expect(startSoloGame).toHaveBeenCalledWith({ durationMs: 90_000, levels: ["easy", "medium"] });
  });

  it("starts the game on the levels picked, in their order however they were picked", async () => {
    await openSolo();
    await toggle("Impossible");
    await toggle("Easy");
    await toggle("Hard");
    await start();
    expect(startSoloGame).toHaveBeenCalledWith({ durationMs: 90_000, levels: ["medium", "hard", "impossible"] });
  });

  it("keeps one level picked at least: the last one can't be unpicked", async () => {
    await openSolo();
    await toggle("Easy");
    expect(pickedLevels()).toEqual(["Medium"]);
    expect(levelBox("Medium").disabled).toBe(true);
    await toggle("Medium");
    expect(pickedLevels()).toEqual(["Medium"]);
  });

  it("starts the next visit from the player's last pick", async () => {
    await openSolo();
    await toggle("Easy");
    await toggle("Hard");
    await reopenSolo();
    expect(pickedLevels()).toEqual(["Medium", "Hard"]);
  });

  it("reads a pick this device kept with the hardest level under its former name, legendary, as Impossible", async () => {
    localStorage.setItem("initle:levels", '["hard","legendary"]');
    await openSolo();
    expect(pickedLevels()).toEqual(["Hard", "Impossible"]);
  });

  it("starts from the default levels when what this device kept isn't a pick", async () => {
    for (const kept of ["[]", '["extreme"]', '{"min":1,"max":3}', "not json"]) {
      localStorage.setItem("initle:levels", kept);
      await reopenSolo();
      expect(pickedLevels(), kept).toEqual(["Easy", "Medium"]);
    }
  });
});
