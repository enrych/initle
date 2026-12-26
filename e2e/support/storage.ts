// Reading what the web app keeps in the browser's localStorage. The keys are the app's own (apps/web/src).
import type { Avatar } from "@initle/core";
import type { Page } from "@playwright/test";
import { IDENTITY_KEY } from "../../apps/web/src/shared/player/identity";
import { ME_KEY } from "../../apps/web/src/shared/player/player";

export type StoredIdentity = { token: string; name?: string; avatar?: string };
export type StoredMe = { id: string; name: string; avatar: Avatar };

export const readStored = <T>(page: Page, key: string): Promise<T | null> => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);
/** The page's player, as the app cached it (friend code, name). */
export const storedMe = (page: Page) => readStored<StoredMe>(page, ME_KEY);
export const storedFriendCode = async (page: Page) => (await storedMe(page))?.id;
export const storedToken = async (page: Page) => (await readStored<StoredIdentity>(page, IDENTITY_KEY))!.token;
