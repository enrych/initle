// Another device of a player: a phone holding nothing of the player but their token (as after signing in
// there), whose browser clock stands at the Workers' calendar (TEST_NOW), so the pages read the player's dates on it.
import type { BrowserContext, BrowserContextOptions } from "@playwright/test";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { PHONE } from "./devices";
import type { NewContext } from "./fixtures";
import { TEST_NOW } from "./workers";

export async function newDeviceOf(newContext: NewContext, token: string, device: BrowserContextOptions = PHONE): Promise<BrowserContext> {
  const context = await newContext(device);
  await context.clock.setFixedTime(TEST_NOW);
  await context.addInitScript(
    ({ key, token }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ token, name: "" }));
    },
    { key: IDENTITY_KEY, token },
  );
  return context;
}
