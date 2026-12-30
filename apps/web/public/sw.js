// Initle service worker: makes the site installable, lets the app open while offline, and shows invite
// notifications (Web Push, see src/features/notifications/push.ts).
// Only the page shell and its static files are cached. Game data (/api, /parties) always goes to the network.
// One cache per build (the build writes its id here, vite.config.ts): activating a new build deletes the old one.
const CACHE = "initle-__BUILD_ID__";
const SHELL = "/";
const NOTIFICATION_ICON = "/icon-192.png";
// Core's TOKEN_HEADER (packages/core/src/api.ts): this file is served as written, so it can't import it.
const TOKEN_HEADER = "x-initle-token";
/** How long a call to the API from here (declining an invite, saving a subscription) may take. */
const API_TIMEOUT_MS = 15_000;
const PUSH_PATH = "/api/push";
// The token mirror src/shared/player/identity.ts writes: database, version, object store and key.
const MIRROR_DB = "initle";
const MIRROR_DB_VERSION = 1;
const MIRROR_STORE = "kv";
const MIRROR_TOKEN_KEY = "token";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([SHELL, "/icon.svg"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const cacheable = (res) => res.ok && res.type === "basic" && !res.redirected;

async function put(key, res) {
  if (cacheable(res)) await (await caches.open(CACHE)).put(key, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/parties/")) return;

  // Pages: always try the network first so a new version shows up at once; offline, open the saved shell.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => put(SHELL, res))
        .catch(async () => (await caches.match(SHELL)) ?? Response.error()),
    );
    return;
  }
  // Built files have a hash in their name and never change: serve from the cache when we have them.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.match(req).then((hit) => hit ?? fetch(req).then((res) => put(req, res))));
    return;
  }
  // Icons, manifest and the like: network first, saved copy when offline.
  event.respondWith(
    fetch(req)
      .then((res) => put(req, res))
      .catch(async () => (await caches.match(req)) ?? Response.error()),
  );
});

/** `fetch` that gives up after API_TIMEOUT_MS (a controller and a timer: AbortSignal.timeout is missing on iOS 15). */
function fetchWithTimeout(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

/** The player's token, which the page mirrors into IndexedDB (a service worker can't read localStorage). */
function token() {
  return new Promise((resolve) => {
    const open = indexedDB.open(MIRROR_DB, MIRROR_DB_VERSION);
    open.onupgradeneeded = () => open.result.createObjectStore(MIRROR_STORE);
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const get = open.result.transaction(MIRROR_STORE).objectStore(MIRROR_STORE).get(MIRROR_TOKEN_KEY);
      get.onsuccess = () => resolve(get.result ?? null);
      get.onerror = () => resolve(null);
    };
  });
}

// Always show a notification: browsers require one per push (Safari drops subscriptions that stay silent).
self.addEventListener("push", (event) => {
  let msg = null;
  try {
    msg = event.data?.json() ?? null;
  } catch {
    /* not ours: still show something */
  }
  event.waitUntil(
    (async () => {
      if (!msg?.room && msg?.kind !== "streak") return self.registration.showNotification("Initle", { body: "Open Initle to see what's new.", icon: NOTIFICATION_ICON });
      await self.registration.showNotification(msg.title || "Initle", {
        body: msg.body,
        // A repeat replaces the old one.
        tag: msg.tag || msg.inviteId,
        icon: NOTIFICATION_ICON,
        data: msg,
        actions: msg.kind === "invite" ? [{ action: "play", title: "Play" }, { action: "decline", title: "Decline" }] : [],
      });
      // The open app shows its own pop-up too (room messages only).
      if (!msg.room) return;
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of wins) if (c.visibilityState === "visible") c.postMessage({ type: "push", msg });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  const msg = event.notification.data;
  event.notification.close();
  if (event.action === "decline") {
    if (!msg?.room) return;
    event.waitUntil(
      token()
        .then((t) => t && fetchWithTimeout(`/api/invites/${encodeURIComponent(msg.inviteId)}/decline`, { method: "POST", headers: { [TOKEN_HEADER]: t } }))
        // Offline: the invite stays until its room ends.
        .catch(() => {}),
    );
    return;
  }
  // Play, or a tap on the notification. "X is in" goes to the inviter, who just opens the room; a streak reminder
  // opens the Daily; the generic notification (a push we couldn't read) opens Home.
  const room = msg?.room ? `/r/${encodeURIComponent(msg.room)}` : null;
  const url = msg?.kind === "streak" ? "/daily" : !room ? "/" : msg.kind === "invite" ? `${room}?invite=${encodeURIComponent(msg.inviteId)}` : room;
  event.waitUntil(
    (async () => {
      const [win] = await self.clients.matchAll({ type: "window" });
      if (win) {
        await win.focus();
        if (await win.navigate(url).catch(() => null)) return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// The browser replaced this device's subscription (mostly Firefox, on expiry), likely while the app is closed: save the
// new one for the same player now, or their pushes go to the dead endpoint until the app's next open (syncPush).
self.addEventListener("pushsubscriptionchange", (event) => {
  // Offline, no token, or the API down: the app saves it on its next open.
  event.waitUntil(saveRotatedSubscription(event.oldSubscription, event.newSubscription).catch(() => {}));
});

/** Saves `newSubscription` (null: the browser made none, so subscribe again) for the player, and drops the old one. */
async function saveRotatedSubscription(oldSubscription, newSubscription) {
  const subscription = newSubscription ?? (await resubscribe(oldSubscription));
  const playerToken = await token();
  if (!playerToken) return;
  await sendToApi("POST", playerToken, subscription.toJSON());
  // Same endpoint with new keys: the POST above already replaced the row, so deleting it would drop the new one.
  if (oldSubscription && oldSubscription.endpoint !== subscription.endpoint) await sendToApi("DELETE", playerToken, { endpoint: oldSubscription.endpoint });
}

/** A new subscription with the old one's server key, or else the Worker's. */
async function resubscribe(oldSubscription) {
  const applicationServerKey = oldSubscription?.options?.applicationServerKey ?? (await fetchServerKey());
  return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

async function fetchServerKey() {
  const res = await fetchWithTimeout(`${PUSH_PATH}/key`);
  const { key } = await res.json();
  if (!key) throw new Error("The server has no push key.");
  return fromBase64url(key);
}

async function sendToApi(method, playerToken, body) {
  const res = await fetchWithTimeout(PUSH_PATH, { method, headers: { [TOKEN_HEADER]: playerToken, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${PUSH_PATH}: ${res.status}`);
}

// Core's fromB64url (packages/core/src/bytes.ts), which this file can't import.
function fromBase64url(text) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
