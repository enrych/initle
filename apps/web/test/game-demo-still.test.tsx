// @vitest-environment happy-dom
// The guide's game playing itself, with reduced motion (#327): its last frame at once, still. A file of its own, as
// motion reads the preference once per page.
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GameDemo } from "../src/shared/game/GameDemo";

it("shows every entry at once, the names marked with their kind and the entry that doesn't count with why, the newest first", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion"), addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<GameDemo />));
  const lines = [...container.querySelectorAll("ol li")].map((line) => line.textContent);
  expect(lines).toEqual(["Glass of tea✗not a name", "Ghost of Tsushima🎮✓", "Game of Thrones📺✓"]);
  act(() => root.unmount());
});
