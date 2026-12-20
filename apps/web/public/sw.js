// Initle service worker: makes the site installable, lets the app open while offline, and shows invite
// notifications (Web Push, see src/lib/push.ts).
// Only the page shell and its static files are cached. Game data (/api, /parties) always goes to the network.
const CACHE = "initle-v2";
const SHELL = "/";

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

// ---------- Invite notifications ----------

/** The player's token, which the page mirrors into IndexedDB (we can't read localStorage here). */
function token() {
  return new Promise((resolve) => {
    const open = indexedDB.open("initle", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const get = open.result.transaction("kv").objectStore("kv").get("token");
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
      if (!msg?.room && msg?.kind !== "streak") return self.registration.showNotification("Initle", { body: "Open Initle to see what's new.", icon: "/icon-192.png" });
      await self.registration.showNotification(msg.title || "Initle", {
        body: msg.body,
        tag: msg.tag || msg.inviteId, // a repeat replaces the old one
        icon: "/icon-192.png",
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
        .then((t) => t && fetch(`/api/invites/${encodeURIComponent(msg.inviteId)}/decline`, { method: "POST", headers: { "x-initle-token": t } }))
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
