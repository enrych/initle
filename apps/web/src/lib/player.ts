// This device's player on the server. The player is identified by the device token in lib/identity (sent as a
// header, never shown).
import { createExternalStore, useExternalStore } from "./external-store";
import { ApiError, call, callWithBody } from "./http";
import { isReturningFromGoogle } from "./google-return";
import { getIdentity, saveIdentity, suggestName } from "./identity";
import { store } from "./storage";
import type { DailyRecord } from "./streak";

export type Me = { id: string; name: string; avatar: string; hidden: boolean; reminders: boolean; streak: number; best: number; daily: DailyRecord };
export type PlayerSettings = { hidden?: boolean; reminders?: boolean };

const ME_KEY = "initle:me";

/** How long anything waits for the startup check before going on in quiet guest mode. */
const READY_MS = 3000;

// Quiet guest mode: the server declined to create a player for this device (too many new players from this network),
// or the startup check didn't answer within READY_MS. Until GUEST_RETRY_MS has passed the app plays on as a guest
// without a player and doesn't ask again, so nothing fails or hangs in the background.
const GUEST_RETRY_MS = 60_000;
// The server's message for its new-player limit (apps/server/src/social.ts TOO_MANY).
const TOO_MANY_PLAYERS = /Too many new players/;
const TOO_MANY_PLAYERS_MESSAGE = "Too many new players from your network. Try again in a minute.";
const UNREACHABLE_MESSAGE = "Can't reach the server right now. Try again in a minute.";

let guestMode: { since: number; reason: string } | null = null;
let profileSave: Promise<Me> | null = null;
let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

/** The player as last sent by the server, kept on this device so screens can show it at once. */
const player = createExternalStore<Me | null>(store.get<Me | null>(ME_KEY, null));

export const cachedMe = () => player.get();

/** cachedMe, re-rendering when the server sends the player again. */
export const useCachedMe = () => useExternalStore(player);

/** This device now plays as `me`. */
export function rememberPlayer(me: Me) {
  store.set(ME_KEY, me);
  player.set(me);
}

export function forgetPlayer() {
  store.remove(ME_KEY);
  player.set(null);
}

/** Another tab saved or forgot the player. */
function followOtherTabs() {
  window.addEventListener("storage", (e) => {
    if (e.key === ME_KEY) player.set(store.get<Me | null>(ME_KEY, null));
  });
}

/** The account's Daily record the server sent after a finish: the copy kept with the player. */
export function rememberDailyRecord(record: DailyRecord) {
  const me = cachedMe();
  if (me) rememberPlayer({ ...me, streak: record.streak, best: record.best, daily: record });
}

/**
 * Resolves once startup has made sure this device has a player, gave up, or took longer than READY_MS. Never hangs.
 * A room join waits for it: rooms only seat players made here, over HTTP; a token without one sits as a guest.
 */
export const playerReady = () => ready;

/**
 * Make sure the server knows this player under their current name and avatar (players who never picked a name get a
 * suggested one). Waits for the startup check first, so a device over the new-player limit asks nothing.
 */
export const ensureProfile = (): Promise<Me> => ready.then(() => saveProfile({}));

/** Save the player's leaderboard and reminder settings (with their current name and avatar), after the startup check. */
export const savePlayerSettings = (settings: PlayerSettings): Promise<Me> => ready.then(() => saveProfile(settings));

function saveProfile(settings: PlayerSettings): Promise<Me> {
  const guest = activeGuestMode();
  if (guest) return Promise.reject(new ApiError(guest.reason));
  const identity = getIdentity().name ? getIdentity() : saveIdentity({ name: suggestName() });
  const cached = cachedMe();
  const upToDate = cached && cached.name === identity.name && cached.avatar === identity.avatar;
  if (upToDate && settings.hidden === undefined && settings.reminders === undefined) return Promise.resolve(cached);
  if (profileSave) return profileSave.then(() => saveProfile(settings));
  profileSave = callWithBody<Me>("/api/me", "POST", { name: identity.name, avatar: identity.avatar, ...settings })
    .then((me) => {
      rememberPlayer(me);
      return me;
    })
    .catch((e: unknown) => {
      if (e instanceof Error && TOO_MANY_PLAYERS.test(e.message)) enterGuestMode(TOO_MANY_PLAYERS_MESSAGE);
      throw e;
    })
    .finally(() => {
      profileSave = null;
    });
  return profileSave;
}

/** Guest mode, while it lasts: a player saved since (cachedMe) ends it too. */
function activeGuestMode() {
  return !cachedMe() && guestMode && Date.now() - guestMode.since < GUEST_RETRY_MS ? guestMode : null;
}

function enterGuestMode(reason: string) {
  guestMode = { since: Date.now(), reason };
}

/**
 * On every app start. Every visitor has a player from their first visit: the server creates it (with a suggested
 * name) on the first request that carries the token, here at the latest. A nickname picked on this device is sent
 * next. A device that never picked one keeps it unpicked (room links still ask), and the server's name stands
 * until they do. The GET is also presence for friends' lists ("active 3m ago").
 * Not while coming back from sign-in: that page adopts the signed-in player before anything is sent.
 */
export function startPlayer() {
  followOtherTabs();
  if (isReturningFromGoogle()) return markReady();
  let settled = false;
  const check = checkPlayer().finally(() => {
    settled = true;
  });
  const late = new Promise<void>((resolve) =>
    setTimeout(() => {
      // Still waiting on the server: don't let anything hang on it. If it answers later, cachedMe ends guest mode.
      if (!settled) enterGuestMode(UNREACHABLE_MESSAGE);
      resolve();
    }, READY_MS),
  );
  void Promise.race([check, late]).then(markReady);
}

async function checkPlayer(): Promise<void> {
  try {
    // null: the server didn't make a player for this device (too many new players from this network).
    const me = await call<Me | null>("/api/me");
    if (!me) return enterGuestMode(TOO_MANY_PLAYERS_MESSAGE);
    rememberPlayer(me);
    if (getIdentity().name) await saveProfile({});
  } catch {
    // Unreachable or refused: the app plays on, and the next ensureProfile asks again.
  }
}
