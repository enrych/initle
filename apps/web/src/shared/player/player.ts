// This device's player on the server. The player is identified by the token in shared/player/identity (sent as a
// header, never shown).
import { type Me, ApiErrorCode } from "@initle/core/client";
import { createExternalStore, useExternalStore } from "../storage/external-store";
import { ApiError, call, callWithBody } from "../api/http";
import { isReturningFromGoogle } from "./google-return";
import { getIdentity, saveIdentity, suggestName } from "./identity";
import { store } from "../storage/storage";

export type PlayerSettings = { showPhoto?: boolean; hidden?: boolean; reminders?: boolean };

/** `:2`: the saved player's avatar is an emoji or a photo. */
export const ME_KEY = "initle:me:2";
/** Where builds kept the player while an avatar was only an emoji: a shape this build can't show. */
const ME_KEY_BEFORE_PHOTOS = "initle:me";

/** How long anything waits for the startup check before going on in quiet guest mode. */
const READY_MS = 3000;

// Quiet guest mode: the server declined to create a player for this device (too many new players from this network),
// or the startup check didn't answer within READY_MS. Until GUEST_RETRY_MS has passed the app plays on as a guest
// without a player and doesn't ask again, so nothing fails or hangs in the background.
const GUEST_RETRY_MS = 60_000;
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

let playerDateEnd: ReturnType<typeof setTimeout> | undefined;

/** The server sent the player: this device plays as them, and asks again once their date ends there (a new day's streak). */
export function rememberPlayerFromServer(me: Me) {
  rememberPlayer(me);
  clearTimeout(playerDateEnd);
  playerDateEnd = setTimeout(() => void reloadPlayer(), me.msLeftToday);
}

async function reloadPlayer() {
  try {
    const me = await call<Me | null>("/api/me");
    if (me) rememberPlayerFromServer(me);
  } catch {
    // Unreachable: the device shows the last day's streak until the app is next opened, which asks again.
  }
}

export function forgetPlayer() {
  clearTimeout(playerDateEnd);
  store.remove(ME_KEY);
  player.set(null);
}

/** Another tab saved or forgot the player. */
function followOtherTabs() {
  window.addEventListener("storage", (e) => {
    if (e.key === ME_KEY) player.set(store.get<Me | null>(ME_KEY, null));
  });
}

/**
 * At startup: drop the player older builds saved under their own key. Nothing reads it (the startup check saves the
 * player again under ME_KEY); this can go once every device has opened a build that has it.
 */
export function forgetPlayerSavedBeforePhotos() {
  store.remove(ME_KEY_BEFORE_PHOTOS);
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

/** Save the player's photo, leaderboard and reminder settings (with their current name and avatar), after the startup check. */
export const savePlayerSettings = (settings: PlayerSettings): Promise<Me> => ready.then(() => saveProfile(settings));

function saveProfile(settings: PlayerSettings): Promise<Me> {
  const guest = activeGuestMode();
  if (guest) return Promise.reject(new ApiError(guest.reason));
  const identity = getIdentity().name ? getIdentity() : saveIdentity({ name: suggestName() });
  const cached = cachedMe();
  const upToDate = cached && cached.name === identity.name && cached.avatar.emoji === identity.avatar;
  if (upToDate && Object.keys(settings).length === 0) return Promise.resolve(cached);
  if (profileSave) return profileSave.then(() => saveProfile(settings));
  profileSave = callWithBody<Me>("/api/me", "POST", { name: identity.name, avatar: identity.avatar, ...settings })
    .then((me) => {
      rememberPlayerFromServer(me);
      return me;
    })
    .catch((e: unknown) => {
      if (isTooManyPlayers(e)) enterGuestMode(e.message);
      throw e;
    })
    .finally(() => {
      profileSave = null;
    });
  return profileSave;
}

/** The server's new-player backstop refused this device a player. */
const isTooManyPlayers = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 429 && e.code === ApiErrorCode.TOO_MANY_PLAYERS;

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
    rememberPlayerFromServer(me);
    if (getIdentity().name) await saveProfile({});
  } catch {
    // Unreachable or refused: the app plays on, and the next ensureProfile asks again.
  }
}
