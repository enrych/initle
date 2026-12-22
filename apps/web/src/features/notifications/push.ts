// Invite notifications (Web Push). The service worker (public/sw.js) shows them; this module turns them on and off,
// keeps this browser's subscription saved for whoever plays here now, and passes pushes that arrive while the app is
// open to the page.
import { fromB64url, type PushMessage } from "@initle/core/client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createExternalStore } from "../../shared/storage/external-store";
import { isReturningFromGoogle } from "../../shared/player/google-return";
import { call, callWithBody } from "../../shared/api/http";
import { getIdentity, mirrorToken } from "../../shared/player/identity";
import { ensureProfile } from "../../shared/player/player";
import { isAskDue, recordAsk, stopAsking } from "./push-ask";
import { isIos, isStandalone } from "../../shared/pwa/pwa";
import { store } from "../../shared/storage/storage";

/** A push about a room (an invite, or "X is in"): the open app shows it too. */
export type RoomPushMessage = Extract<PushMessage, { kind: "invite" | "joined" }>;
export type PushState = "on" | "off" | "needs-install" | "unsupported" | "blocked";

/** "<player id> <endpoint>" last saved to the server, so a page load only saves again when either changes. */
const SYNCED_KEY = "initle:pushSynced";
const PUSH_PATH = "/api/push";

/** `serverKey`: the server's VAPID public key; undefined until fetched, null when it has none (no pushes can be sent). */
const push = createExternalStore<{ serverKey: string | null | undefined; subscribed: boolean }>({ serverKey: undefined, subscribed: false });
const inviteListeners = new Set<(m: RoomPushMessage) => void>();

const isSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function pushState(): PushState {
  const { serverKey, subscribed } = push.get();
  // Until the server's key is known, nothing offers Allow (or Home Screen steps): with no key it would ask for nothing.
  if (!serverKey) return "unsupported";
  // iPhone and iPad only offer push to apps added to the Home Screen.
  if (isIos() && !isStandalone()) return "needs-install";
  if (!isSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return subscribed && Notification.permission === "granted" ? "on" : "off";
}

/** Whether the server can send pushes at all (false until its key is known). */
export const pushAvailable = () => !!push.get().serverKey;

/** pushState(), re-rendering when it changes (also between the first render and subscribing: the key can land then). */
export const usePushState = (): PushState => useSyncExternalStore(push.subscribe, pushState);

/** Ask for permission, subscribe and save the subscription. False: permission refused or push unavailable. */
export async function enablePush(): Promise<boolean> {
  // pushState() is only on/off once the key is known, so no fetch runs before the permission prompt.
  const key = push.get().serverKey;
  const state = pushState();
  if (!key || (state !== "off" && state !== "on")) return false;
  // First, while the tap still counts as a user gesture (Safari only shows the prompt then).
  const permission = await Notification.requestPermission();
  push.notify();
  if (permission !== "granted") return false;
  const registration = await activeRegistration();
  if (!registration) return false;
  await ensureProfile();
  const subscription =
    (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) }));
  await saveSubscription(subscription);
  // Turned on, maybe from the account sheet.
  stopAsking();
  setSubscribed(true);
  return true;
}

/** Stop invite notifications on this browser. */
export async function disablePush(): Promise<void> {
  const subscription = await (await activeRegistration())?.pushManager.getSubscription();
  if (subscription) {
    // A dead row is dropped on the next send anyway.
    await callWithBody(PUSH_PATH, "DELETE", { endpoint: subscription.endpoint }).catch(() => {});
    // Already gone in the browser.
    await subscription.unsubscribe().catch(() => {});
  }
  store.remove(SYNCED_KEY);
  setSubscribed(false);
}

/** This browser's push endpoint, if it has a subscription. */
export async function pushEndpoint(): Promise<string | null> {
  return (await currentSubscription())?.endpoint ?? null;
}

/** This browser's push subscription, or null (none, no service worker, or push unsupported). */
export async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await activeRegistration().catch(() => null);
  return (await registration?.pushManager.getSubscription().catch(() => null)) ?? null;
}

/** Pushes that arrive while the app is open and visible (the system notification shows too). */
export function onInviteMessage(listener: (m: RoomPushMessage) => void): () => void {
  inviteListeners.add(listener);
  return () => void inviteListeners.delete(listener);
}

/** At startup. */
export function initPush() {
  // Fetched even where push isn't supported: iPhone Safari outside the Home Screen shows install steps.
  const keyLoaded = loadServerKey();
  if (!isSupported()) return;
  // Players from before the mirror existed.
  mirrorToken(getIdentity().token);
  navigator.serviceWorker.addEventListener("message", (e) => forwardInviteMessage(e.data));
  // Push stays off until the next page load.
  void restoreSubscription(keyLoaded).catch(() => {});
}

function loadServerKey(): Promise<void> {
  return call<{ key: string | null }>(`${PUSH_PATH}/key`)
    .then((r) => push.set({ ...push.get(), serverKey: r.key ?? null }))
    // No key: push is offered as unsupported.
    .catch(() => {});
}

function forwardInviteMessage(data: unknown) {
  const posted = data as { type?: string; msg?: PushMessage } | null;
  const message = posted?.type === "push" ? posted.msg : null;
  if (message && message.kind !== "streak") inviteListeners.forEach((listener) => listener(message));
}

async function restoreSubscription(keyLoaded: Promise<void>) {
  const registration = await activeRegistration();
  setSubscribed(!!(await registration?.pushManager.getSubscription()));
  await keyLoaded;
  // Back from Google sign-in: this device may be another player now, and nothing may send the old
  // profile before finishGoogle adopts the new one. It calls syncPush itself.
  if (!isReturningFromGoogle()) await syncPush();
}

/**
 * The subscription follows whoever plays here: after signing in (or out, as a new guest) save it again
 * for the player this device is now. Does nothing if it's already saved for them.
 */
export async function syncPush(): Promise<void> {
  const subscription = await (await activeRegistration())?.pushManager.getSubscription();
  if (!subscription || Notification.permission !== "granted") return;
  if (store.get(SYNCED_KEY, "") !== syncedValue((await ensureProfile()).id, subscription.endpoint)) await saveSubscription(subscription);
}

async function saveSubscription(subscription: PushSubscription) {
  const me = await ensureProfile();
  await callWithBody(PUSH_PATH, "POST", subscription.toJSON());
  store.set(SYNCED_KEY, syncedValue(me.id, subscription.endpoint));
}

const syncedValue = (playerId: string, endpoint: string) => `${playerId} ${endpoint}`;

/** The registered service worker (none in development), once it's active. */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isSupported() || !(await navigator.serviceWorker.getRegistration())) return null;
  return navigator.serviceWorker.ready;
}

function setSubscribed(subscribed: boolean) {
  push.set({ ...push.get(), subscribed });
}

/**
 * The "never miss a challenge" sheet: opens where it's mounted when push is off (or needs the Home Screen)
 * and an ask is due, and counts as asked as it opens. Once open it stays until dismissed, whatever the state.
 */
export function useNotifyPrompt(): { show: boolean; dismiss(): void } {
  const state = usePushState();
  const [open, setOpen] = useState(false);
  const eligible = state === "off" || state === "needs-install";
  useEffect(() => {
    // Re-read storage here: another mounted prompt may have just opened (and counted) this ask.
    if (open || !eligible || !isAskDue()) return;
    recordAsk();
    setOpen(true);
  }, [eligible, open]);
  return { show: open, dismiss: () => setOpen(false) };
}
