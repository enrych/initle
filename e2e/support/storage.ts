// What the web app keeps in the browser's localStorage (owners: apps/web/src/lib/identity.ts, social.ts, push.ts).
import type { Page } from "@playwright/test";

export const IDENTITY_KEY = "initle:identity";
export const ME_KEY = "initle:me";
export const NOTIFY_ASKED_KEY = "initle:notifyAsked";
export const SOLO_KEY = "initle:solo";
/** The Daily last opened on this device, written whenever today's Daily opens. */
export const DAILY_LAST_KEY = "initle:daily:last";

export type StoredIdentity = { token: string; name?: string; avatar?: string };
export type StoredMe = { id: string; name: string; avatar: string };

export const readStored = <T>(page: Page, key: string): Promise<T | null> => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);
/** The page's player, as the app cached it (friend code, name). */
export const storedMe = (page: Page) => readStored<StoredMe>(page, ME_KEY);
export const storedFriendCode = async (page: Page) => (await storedMe(page))?.id;
export const storedToken = async (page: Page) => (await readStored<StoredIdentity>(page, IDENTITY_KEY))!.token;
