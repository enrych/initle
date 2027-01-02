// @vitest-environment happy-dom
// Solo's reveal (#230): the server refuses it until the game has ended by its own clock, so the page must not ask a
// moment early. The server stamps a game's start at the end of the start request, after the draw.
import type { NewSoloGame, SoloGame } from "@initle/core/client";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoloPage } from "../src/features/solo/Solo";
import { loadSoloReveal, startSoloGame } from "../src/features/solo/solo-api";

vi.mock("../src/features/solo/solo-api", () => ({
  startSoloGame: vi.fn(),
  checkSoloEntry: vi.fn(),
  loadSoloReveal: vi.fn(),
  reportSoloEntry: vi.fn(),
}));
// The games here run past their stuck hint's time; what it says is stuck-hint.test.tsx's.
vi.mock("../src/shared/api/api", () => ({ api: { stuckHint: vi.fn(() => new Promise(() => {})) } }));
vi.mock("../src/shared/effects/sound", () => ({ sfx: new Proxy({}, { get: () => () => {} }) }));

const SENT_AT = Date.parse("2026-12-27T10:00:00.000Z");
/** The start request's round trip; the server stamped the start as it answered, not halfway through. */
const ROUND_TRIP_MS = 400;
const GAME_MS = 60_000;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom rejects the cancelled animations of screens that are swapped out.
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(SENT_AT);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
});

/** Starts a game whose server shares this clock and stamped its start when it answered, ROUND_TRIP_MS after the ask. */
async function startGame(): Promise<SoloGame> {
  const startedAt = SENT_AT + ROUND_TRIP_MS;
  const game: NewSoloGame = { token: "game-token", initials: "RP", startedAt, endsAt: startedAt + GAME_MS, stuckHintShownWithMsLeft: 30_000, stuckHint: null };
  vi.mocked(startSoloGame).mockImplementation(async () => {
    vi.setSystemTime(startedAt);
    return game;
  });
  vi.mocked(loadSoloReveal).mockResolvedValue({ missed: [] });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <SoloPage />
      </MemoryRouter>,
    ),
  );
  const start = [...container.querySelectorAll("button")].find((button) => button.textContent === "Start")!;
  await act(async () => start.click());
  return game;
}

describe("Solo's reveal", () => {
  it("is not asked for before the game has ended on the server", async () => {
    const game = await startGame();
    await act(async () => vi.advanceTimersByTime(game.endsAt - 1 - Date.now()));
    expect(loadSoloReveal).not.toHaveBeenCalled();
  });

  it("is asked for once the game has ended on the server", async () => {
    const game = await startGame();
    await act(async () => vi.advanceTimersByTime(game.endsAt - Date.now()));
    await act(async () => vi.advanceTimersByTime(0));
    expect(loadSoloReveal).toHaveBeenCalledTimes(1);
  });
});
