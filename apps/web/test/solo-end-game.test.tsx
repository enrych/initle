// @vitest-environment happy-dom
// Ending a Solo game early (#303): End game stops it on the server and goes straight to the reveal, as the clock
// running out does.
import type { SoloGame } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoloPage } from "../src/features/solo/Solo";
import { endSoloGame, loadSoloReveal, startSoloGame } from "../src/features/solo/solo-api";
import { api } from "../src/shared/api/api";

vi.mock("../src/features/solo/solo-api", () => ({
  startSoloGame: vi.fn(),
  endSoloGame: vi.fn(),
  checkSoloEntry: vi.fn(),
  loadSoloReveal: vi.fn(),
  reportSoloEntry: vi.fn(),
}));
vi.mock("../src/shared/api/api", () => ({ api: { offeredLetters: vi.fn() } }));
vi.mock("../src/shared/effects/sound", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));

const NOW = Date.parse("2026-12-27T10:00:00.000Z");
const GAME: SoloGame = { token: "game-token", initials: "RP", startedAt: NOW, endsAt: NOW + 60_000 };
/** The game as the server ended it, 10 s in. */
const ENDED: SoloGame = { ...GAME, token: "ended-token", endsAt: NOW + 10_000 };

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  vi.mocked(api.offeredLetters).mockResolvedValue({ offered: { min: 1, max: 3 } });
  vi.mocked(startSoloGame).mockResolvedValue(GAME);
  vi.mocked(endSoloGame).mockResolvedValue(ENDED);
  vi.mocked(loadSoloReveal).mockResolvedValue({ missed: [] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const buttonNamed = (name: string) => [...container.querySelectorAll("button")].find((button) => button.textContent === name);

async function playSolo() {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <SoloPage />
      </MemoryRouter>,
    ),
  );
  await act(async () => buttonNamed("Start")!.click());
}

describe("End game in Solo", () => {
  it("shows while the game is played", async () => {
    await playSolo();
    expect(buttonNamed("End game")).toBeDefined();
  });

  it("ends the game on the server and shows the reveal, with the names the ended game missed", async () => {
    await playSolo();
    vi.setSystemTime(NOW + 10_000);
    await act(async () => buttonNamed("End game")!.click());
    await act(async () => vi.advanceTimersByTime(0));
    expect(endSoloGame).toHaveBeenCalledWith({ token: GAME.token });
    expect(buttonNamed("Play again")).toBeDefined();
    expect(buttonNamed("End game")).toBeUndefined();
    expect(loadSoloReveal).toHaveBeenCalledWith({ token: ENDED.token, foundEntityIds: [] });
  });
});
