// Invite notifications (Web Push). The service worker (public/sw.js) shows them; this file turns them
// on and off, keeps this browser's subscription saved for whoever plays here now, and passes pushes
// that arrive while the app is open to the page.
import { useEffect, useState } from "react";
import { ApiError } from "./api";
import { getIdentity, mirrorToken } from "./identity";
import { isIos, isStandalone } from "./pwa";
import { authHeaders, ensureProfile } from "./social";
import { store } from "./storage";

/** What the server sends (apps/server/src/push.ts). */
export type PushMessage = { kind: "invite" | "joined"; room: string; inviteId: string; title: string; body: string };
export type PushState = "on" | "off" | "needs-install" | "unsupported" | "blocked";

const ASKED_KEY = "initle:notifyAsked";
/** "<player id> <endpoint>" last saved to the server, so a page load only re-saves when either changes. */
const SYNCED_KEY = "initle:pushSynced";

let subscribed = false;
/** The server's VAPID public key: undefined until fetched, null when it has none (no pushes can be sent). */
let serverKey: string | null | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
const inviteListeners = new Set<(m: PushMessage) => void>();

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function pushState(): PushState {
  // Until the server's key is known, nothing offers Allow (or Home Screen steps): with no key it would ask for nothing.
  if (!serverKey) return "unsupported";
  // iPhone and iPad only offer push to apps added to the Home Screen.
  if (isIos() && !isStandalone()) return "needs-install";
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return subscribed && Notification.permission === "granted" ? "on" : "off";
}

/** Whether the server can send pushes at all (false until its key is known). */
export const pushAvailable = () => !!serverKey;

/** pushState(), re-rendering when it changes. */
export function usePushState(): PushState {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  return pushState();
}

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json", ...authHeaders() }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
  if (!res) throw new ApiError("You seem to be offline.");
  const data = (await res.json().catch(() => ({}))) as { error?: string; key?: string | null };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`);
  return data;
}

/** The registered service worker (none in development), once it's active. */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported() || !(await navigator.serviceWorker.getRegistration())) return null;
  return navigator.serviceWorker.ready;
}

/** This browser's push endpoint, if it has a subscription. */
export async function pushEndpoint(): Promise<string | null> {
  const reg = await registration().catch(() => null);
  return (await reg?.pushManager.getSubscription().catch(() => null))?.endpoint ?? null;
}

async function save(sub: PushSubscription) {
  const me = await ensureProfile();
  await api("POST", "/api/push", sub.toJSON());
  store.set(SYNCED_KEY, `${me.id} ${sub.endpoint}`);
}

const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Ask for permission, subscribe and save the subscription. False: permission refused or push unavailable. */
export async function enablePush(): Promise<boolean> {
  // pushState() is only on/off once the key is known, so no fetch runs before the permission prompt.
  const key = serverKey;
  if (!key || (pushState() !== "off" && pushState() !== "on")) return false;
  // First, while the tap still counts as a user gesture (Safari only shows the prompt then).
  const permission = await Notification.requestPermission();
  changed();
  if (permission !== "granted") return false;
  const reg = await registration();
  if (!reg) return false;
  await ensureProfile();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) }));
  await save(sub);
  store.set(ASKED_KEY, true); // turned on from the account sheet: no need to ask
  subscribed = true;
  changed();
  return true;
}

/** Stop invite notifications on this browser. */
export async function disablePush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await api("DELETE", "/api/push", { endpoint: sub.endpoint }).catch(() => {}); // a dead row is dropped on the next send anyway
    await sub.unsubscribe().catch(() => {});
  }
  store.remove(SYNCED_KEY);
  subscribed = false;
  changed();
}

/** Pushes that arrive while the app is open and visible (the system notification shows too). */
export function onInviteMessage(fn: (m: PushMessage) => void): () => void {
  inviteListeners.add(fn);
  return () => void inviteListeners.delete(fn);
}

/** Call once at startup. */
export function initPush() {
  // Fetched even where push isn't supported: iPhone Safari outside the Home Screen shows install steps.
  const key = api("GET", "/api/push/key")
    .then((r) => {
      serverKey = r.key ?? null;
      changed();
    })
    .catch(() => {});
  if (!supported()) return;
  mirrorToken(getIdentity().token); // players from before the mirror existed
  navigator.serviceWorker.addEventListener("message", (e) => {
    const m = (e.data as { type?: string; msg?: PushMessage } | null)?.type === "push" ? (e.data as { msg: PushMessage }).msg : null;
    if (m) inviteListeners.forEach((fn) => fn(m));
  });
  void (async () => {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    subscribed = !!sub;
    changed();
    await key;
    // Back from Google sign-in: this device may be another player now, and nothing may send the old
    // profile before finishGoogle adopts the new one. It calls syncPush itself.
    if (!new URLSearchParams(location.search).has("google")) await syncPush();
  })().catch(() => {});
}

/**
 * The subscription follows whoever plays here: after signing in (or out, as a new guest) save it again
 * for the player this device is now. Does nothing if it's already saved for them.
 */
export async function syncPush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub && Notification.permission === "granted" && store.get(SYNCED_KEY, "") !== `${(await ensureProfile()).id} ${sub.endpoint}`) await save(sub);
}

/** The "get a buzz" sheet: shown until answered once (either way). */
export function useNotifyPrompt(): { show: boolean; dismiss(): void } {
  const state = usePushState();
  const [asked, setAsked] = useState(() => store.get(ASKED_KEY, false));
  return {
    show: !asked && (state === "off" || state === "needs-install"),
    dismiss: () => {
      store.set(ASKED_KEY, true);
      setAsked(true);
    },
  };
}
