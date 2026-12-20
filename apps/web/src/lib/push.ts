// Invite notifications (Web Push). The service worker (public/sw.js) shows them; this file turns them
// on and off, keeps this browser's subscription saved for whoever plays here now, and passes pushes
// that arrive while the app is open to the page.
import { useEffect, useState, useSyncExternalStore } from "react";
import { ApiError } from "./api";
import { apiFetch } from "./bookmark";
import { getIdentity, mirrorToken } from "./identity";
import { isIos, isStandalone } from "./pwa";
import { authHeaders, ensureProfile } from "./social";
import { store } from "./storage";

/** What the server sends about rooms (apps/server/src/push.ts). Streak reminders (#91) only show as notifications. */
export type PushMessage = { kind: "invite" | "joined"; room: string; inviteId: string; title: string; body: string };
export type PushState = "on" | "off" | "needs-install" | "unsupported" | "blocked";

/** How often the ask screen has shown: { count, lastAt }. Older builds stored `true` (asked once). */
const ASKED_KEY = "initle:notifyAsked";
/** "Not now" isn't forever: the ask screen shows at most this many times, at least ASK_GAP_MS apart. */
const ASK_MAX = 3;
const ASK_GAP_MS = 7 * 24 * 60 * 60 * 1000;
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

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** pushState(), re-rendering when it changes (also between the first render and subscribing: the key can land then). */
export const usePushState = (): PushState => useSyncExternalStore(subscribe, pushState);

async function api(method: string, path: string, body?: unknown) {
  const res = await apiFetch(path, { method, headers: { "content-type": "application/json", ...authHeaders() }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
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
  store.set(ASKED_KEY, { count: ASK_MAX, lastAt: Date.now() }); // turned on (maybe from the account sheet): never ask again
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
    if (m?.room) inviteListeners.forEach((fn) => fn(m));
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

type Asked = { count: number; lastAt: number };

function asked(): Asked {
  const v = store.get<unknown>(ASKED_KEY, null);
  if (v === true) {
    // Asked once by an older build, when unknown: count it as now, so the next ask waits a week.
    const a = { count: 1, lastAt: Date.now() };
    store.set(ASKED_KEY, a);
    return a;
  }
  const a = v as Partial<Asked> | null;
  return typeof a?.count === "number" && typeof a.lastAt === "number" ? { count: a.count, lastAt: a.lastAt } : { count: 0, lastAt: 0 };
}

const askDue = () => {
  const a = asked();
  return a.count < ASK_MAX && Date.now() - a.lastAt >= ASK_GAP_MS;
};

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
    if (open || !eligible || !askDue()) return;
    store.set(ASKED_KEY, { count: asked().count + 1, lastAt: Date.now() });
    setOpen(true);
  }, [eligible, open]);
  return { show: open, dismiss: () => setOpen(false) };
}
