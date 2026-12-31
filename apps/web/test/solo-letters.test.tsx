// @vitest-environment happy-dom
// Solo's letters (#279): the player picks the fewest and most letters of the initials from those the server offers,
// the game starts on that pick, and the next visit starts from it.
import type { LettersRange, SoloGame } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoloPage } from "../src/features/solo/Solo";
import { startSoloGame } from "../src/features/solo/solo-api";
import { api } from "../src/shared/api/api";

vi.mock("../src/features/solo/solo-api", () => ({ startSoloGame: vi.fn(), checkSoloEntry: vi.fn(), loadSoloReveal: vi.fn(), reportSoloEntry: vi.fn() }));
vi.mock("../src/shared/api/api", () => ({ api: { offeredLetters: vi.fn() } }));
vi.mock("../src/shared/effects/sound", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));

const GAME: SoloGame = { token: "game-token", initials: "R", startedAt: 0, endsAt: 60_000 };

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

/** Opens Solo with the server offering `offered`. */
async function openSolo(offered: LettersRange | null) {
  vi.mocked(api.offeredLetters).mockResolvedValue({ offered });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <SoloPage />
      </MemoryRouter>,
    ),
  );
}

async function reopenSolo(offered: LettersRange) {
  act(() => root.unmount());
  root = createRoot(container);
  await openSolo(offered);
}

const group = (label: string) => container.querySelector(`[role="radiogroup"][aria-label="${label}"]`)!;
const optionsOf = (label: string) => [...group(label).querySelectorAll('[role="radio"]')].map((radio) => radio.textContent);
const checkedOf = (label: string) => group(label).querySelector('[aria-checked="true"]')?.textContent ?? null;
const pick = (label: string, letters: number) =>
  act(async () => [...group(label).querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((radio) => radio.textContent === String(letters))!.click());
const startButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Start")!;
const start = () => act(async () => startButton().click());

describe("Solo's letters picker", () => {
  it("offers the letters the server offers, all of them picked before the player's first pick", async () => {
    await openSolo({ min: 1, max: 3 });
    expect(optionsOf("Fewest letters")).toEqual(["1", "2", "3"]);
    expect(optionsOf("Most letters")).toEqual(["1", "2", "3"]);
    expect([checkedOf("Fewest letters"), checkedOf("Most letters")]).toEqual(["1", "3"]);
    await start();
    expect(startSoloGame).toHaveBeenCalledWith({ durationMs: 90_000, letters: { min: 1, max: 3 } });
  });

  it("starts the game on the letters picked", async () => {
    await openSolo({ min: 1, max: 3 });
    await pick("Most letters", 1);
    await start();
    expect(startSoloGame).toHaveBeenCalledWith({ durationMs: 90_000, letters: { min: 1, max: 1 } });
  });

  it("keeps the fewest no more than the most: raising one past the other moves the other with it", async () => {
    await openSolo({ min: 1, max: 3 });
    await pick("Most letters", 1);
    await pick("Fewest letters", 2);
    expect([checkedOf("Fewest letters"), checkedOf("Most letters")]).toEqual(["2", "2"]);
    await pick("Fewest letters", 3);
    await pick("Most letters", 1);
    expect([checkedOf("Fewest letters"), checkedOf("Most letters")]).toEqual(["1", "1"]);
  });

  it("starts the next visit from the player's last pick, brought within what is offered then", async () => {
    await openSolo({ min: 1, max: 3 });
    await pick("Fewest letters", 2);
    await pick("Most letters", 2);
    await reopenSolo({ min: 1, max: 3 });
    expect([checkedOf("Fewest letters"), checkedOf("Most letters")]).toEqual(["2", "2"]);
    await pick("Fewest letters", 3);
    await reopenSolo({ min: 1, max: 2 });
    expect([checkedOf("Fewest letters"), checkedOf("Most letters")]).toEqual(["2", "2"]);
  });

  it("can't start a game while no initials are playable, and says so", async () => {
    await openSolo(null);
    expect(group("Fewest letters")).toBeNull();
    expect(startButton().disabled).toBe(true);
    expect(container.textContent).toContain("no initials to play yet");
  });
});
