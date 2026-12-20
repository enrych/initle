// HTTP test for room invites and Web Push: subscriptions, invites on room create and from a seat,
// accept ("X is in" push to an absent inviter), decline, a push service answering 410, at most one
// invite push per inviter and friend in 10 minutes, and the lobby's "notified" flag for each invite.
// A local receiver on PORTS.push plays the push service and decrypts what the Worker sends (RFC 8291).
// The Worker must run with PUSH_ALLOW_HTTP=1 and a VAPID key pair (scripts/e2e.sh makes a fresh one per run).
// Usage: node e2e/invites.mjs [baseUrl]
import "./client.mjs";
import { createServer } from "node:http";
import { randomBytes, webcrypto } from "node:crypto";
import { PORTS } from "./ports.mjs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const PUSH = `http://localhost:${PORTS.push}`;
const subtle = webcrypto.subtle;
const fail = (msg) => {
  console.error(`INVITES E2E FAILED: ${msg}`);
  process.exit(1);
};
const assert = (cond, msg) => cond || fail(msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const fromB64url = (s) => new Uint8Array(Buffer.from(s, "base64url"));
const enc = new TextEncoder();

// ---------- Fake push service ----------

const received = []; // { path, headers, body }
const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    received.push({ path: req.url, headers: req.headers, body: new Uint8Array(Buffer.concat(chunks)) });
    // "/gone" plays an expired subscription.
    // Connection: close, so the Worker never reuses an idle socket. Pushes here can be about 5 s apart, which is
    // Node's keepAliveTimeout: the stub could close the pooled socket just as the Worker sent the next push on it
    // ("push: send failed [Error: Network connection lost.]", the push never arrives, #84).
    res.writeHead(req.url === "/gone" ? 410 : 201, { connection: "close" }).end();
  });
});
await new Promise((r) => server.listen(PORTS.push, r));
const hits = (path) => received.filter((h) => h.path === path);
/** The n-th push (0-based) delivered to `path`, waiting up to 8 s. */
async function nextPush(path, n) {
  for (let i = 0; i < 160 && !hits(path)[n]; i++) await sleep(50);
  return hits(path)[n] ?? fail(`no push #${n + 1} to ${path} within 8 s`);
}

// A browser's subscription: P-256 key pair and 16-byte auth secret.
async function subscription(path) {
  const keys = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
  const auth = randomBytes(16);
  return { endpoint: `${PUSH}${path}`, keys: { p256dh: b64url(pub), auth: b64url(auth) }, priv: keys.privateKey, pub, auth };
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** RFC 8291 receiver side: decrypt one aes128gcm message. */
async function decrypt(sub, body) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const asKey = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, sub.priv, 256));
  const info = Buffer.concat([enc.encode("WebPush: info\0"), sub.pub, asPublic]);
  const ikm = await hkdf(sub.auth, secret, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ct));
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--;
  assert(plain[end] === 2, "last record delimiter missing");
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end)));
}

/** Checks the VAPID header like a push service would, then decrypts the payload. */
async function openPush(hit, sub, vapidKey, ttl) {
  const auth = hit.headers.authorization ?? "";
  const m = auth.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert(m, "bad Authorization header: " + auth);
  assert(m[4] === vapidKey, "VAPID k= is not the served public key");
  const claims = JSON.parse(Buffer.from(m[2], "base64url").toString());
  assert(claims.aud === PUSH && claims.sub && claims.exp > Date.now() / 1000, "bad JWT claims " + JSON.stringify(claims));
  const pub = fromB64url(vapidKey);
  const jwk = { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)) };
  const key = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64url(m[3]), enc.encode(`${m[1]}.${m[2]}`));
  assert(ok, "VAPID JWT signature doesn't verify");
  assert(hit.headers["content-encoding"] === "aes128gcm", "content-encoding " + hit.headers["content-encoding"]);
  assert(hit.headers.ttl === String(ttl), `TTL ${hit.headers.ttl}, wanted ${ttl}`);
  assert(hit.headers.urgency === "high", "urgency " + hit.headers.urgency);
  return decrypt(sub, hit.body);
}

// ---------- Players ----------

function player(name) {
  const token = randomBytes(16).toString("hex");
  const call = async (path, method = "GET", body, withToken = true) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(withToken ? { "x-initle-token": token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { name, token, call };
}

/** `p` takes a seat in `code` and reads the room's view once (then leaves the socket). */
async function seatView(p, code) {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`);
  let view = null;
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "view" && m.view.me) view = m.view;
  });
  await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
  ws.send(JSON.stringify({ type: "join", token: p.token, name: p.name, avatar: "🦊" }));
  for (let i = 0; i < 100 && !view; i++) await sleep(50);
  ws.close();
  return view ?? fail(`${p.name} got no view of ${code}`);
}
const notified = (view, name) => view.invites.find((i) => i.name === name)?.notified;

try {
  const [ada, bo, cy, dee] = ["Ada", "Bo", "Cy", "Dee"].map(player);
  for (const p of [ada, bo, cy, dee]) {
    const r = await p.call("/api/me", "POST", { name: p.name, avatar: "🦊" });
    assert(r.status === 200, `creating ${p.name}: ${r.status} ${JSON.stringify(r.body)}`);
    p.id = r.body.id;
  }
  for (const f of [bo, cy]) assert((await ada.call("/api/friends", "POST", { code: f.id })).status === 200, `Ada couldn't add ${f.name}`);
  assert((await bo.call("/api/me")).status === 200, "GET /api/me");

  // Push key and subscriptions.
  // Public: the page checks it before a guest has a profile.
  const { status: keyStatus, body: keyRes } = await ada.call("/api/push/key", "GET", undefined, false);
  assert(keyStatus === 200, "push key is public");
  const vapidKey = keyRes.key;
  assert(typeof vapidKey === "string" && fromB64url(vapidKey).length === 65, "push key " + JSON.stringify(keyRes));
  const subs = { bo: await subscription("/bo"), ada: await subscription("/ada"), cy: await subscription("/gone") };
  const save = (p, s) => p.call("/api/push", "POST", { endpoint: s.endpoint, keys: s.keys });
  assert((await bo.call("/api/push", "POST", { endpoint: "nope", keys: subs.bo.keys })).status === 400, "bad endpoint accepted");
  assert((await bo.call("/api/push", "POST", { endpoint: subs.bo.endpoint })).status === 400, "subscription without keys accepted");
  // Only real push services (PUSH_ALLOW_HTTP adds just the localhost fake): no POST reflector to any host.
  for (const endpoint of ["https://example.com/x", "https://fcm.googleapis.com.evil.test/x", "http://example.com/x"])
    assert((await bo.call("/api/push", "POST", { endpoint, keys: subs.bo.keys })).status === 400, "accepted push endpoint " + endpoint);
  assert((await bo.call("/api/push", "POST", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: subs.bo.keys })).status === 200, "FCM endpoint rejected");
  assert((await bo.call("/api/push", "DELETE", { endpoint: "https://fcm.googleapis.com/fcm/send/abc" })).status === 200, "drop FCM endpoint");
  // The endpoint moves to whoever saves it last: Dee first, then Bo.
  assert((await save(dee, subs.bo)).status === 200, "Dee saves /bo");
  for (const [p, s] of [[bo, subs.bo], [ada, subs.ada], [cy, subs.cy]]) assert((await save(p, s)).status === 200, `${p.name} saves push`);

  // Invites need a player; plain rooms don't.
  assert((await ada.call("/api/rooms", "POST", { invite: [bo.id] }, false)).status === 401, "invite without a player");
  assert((await ada.call("/api/rooms", "POST", { invite: [dee.id] })).status === 400, "inviting a stranger on create");
  assert((await ada.call("/api/rooms", "POST", { invite: Array(10).fill(bo.id) })).status === 400, "more than 9 invites");

  // Ada starts a room inviting Bo: Bo's browser gets the invite.
  const created = await ada.call("/api/rooms", "POST", { invite: [bo.id] });
  assert(created.status === 200 && /^[A-Z]{4,5}$/.test(created.body.code), "create with invite " + JSON.stringify(created.body));
  assert(JSON.stringify(created.body.invited) === JSON.stringify([bo.id]), "invited " + JSON.stringify(created.body.invited));
  const code = created.body.code;
  const invite = await openPush(await nextPush("/bo", 0), subs.bo, vapidKey, 300);
  assert(invite.kind === "invite" && invite.room === code && invite.inviteId, "invite payload " + JSON.stringify(invite));
  assert(invite.title === "Ada invited you to play Initle", "title " + invite.title);
  assert(invite.body === "Classic · 8 rounds", "body " + invite.body);

  // Bo sees it on Home; others don't.
  const list = await bo.call("/api/invites");
  const mine = list.body.invites?.find((i) => i.id === invite.inviteId);
  assert(mine && mine.room === code && mine.from?.id === ada.id && mine.from?.name === "Ada", "Bo's invites " + JSON.stringify(list.body));
  assert((await cy.call("/api/invites")).body.invites?.length === 0, "Cy has no invites");
  assert((await cy.call(`/api/invites/${invite.inviteId}/accept`, "POST")).status === 404, "Cy accepted Bo's invite");
  assert((await cy.call(`/api/invites/${invite.inviteId}/decline`, "POST")).status === 404, "Cy declined Bo's invite");

  // Bo accepts while Ada has no socket in the room: Ada gets "Bo is in".
  const acc = await bo.call(`/api/invites/${invite.inviteId}/accept`, "POST");
  assert(acc.status === 200 && acc.body.room === code, "accept " + JSON.stringify(acc.body));
  const joined = await openPush(await nextPush("/ada", 0), subs.ada, vapidKey, 120);
  assert(joined.kind === "joined" && joined.room === code && joined.inviteId === invite.inviteId, "joined payload " + JSON.stringify(joined));
  assert(joined.title === "Bo is in! Join now", "joined title " + joined.title);
  assert(!(await bo.call("/api/invites")).body.invites.some((i) => i.id === invite.inviteId), "accepted invite still listed");
  // Accepting again still answers (the code works anyway) but doesn't buzz Ada twice.
  assert((await bo.call(`/api/invites/${invite.inviteId}/accept`, "POST")).status === 200, "second accept");
  await sleep(800);
  assert(hits("/ada").length === 1, "Ada buzzed twice");

  // A second room from Ada inviting Bo within 10 minutes: the invite is made (Bo sees it), but no second push.
  const spam = await ada.call("/api/rooms", "POST", { invite: [bo.id] });
  assert(spam.status === 200 && JSON.stringify(spam.body.invited) === JSON.stringify([bo.id]), "second room " + JSON.stringify(spam.body));
  assert((await bo.call("/api/invites")).body.invites?.some((i) => i.room === spam.body.code), "Bo doesn't see the second invite");
  await sleep(1000);
  assert(hits("/bo").length === 1, `Bo got ${hits("/bo").length} invite pushes from Ada within 10 minutes`);
  // The lobby says so: no buzz inside the cap.
  assert(notified(await seatView(ada, spam.body.code), "Bo") === false, "capped invite shows as notified");

  // Ada takes her seat (her account, by token) and invites Cy from inside the room.
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`);
  let view = null;
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "view") view = m.view;
  });
  await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
  ws.send(JSON.stringify({ type: "join", token: ada.token, name: "Ada", avatar: "🦊" }));
  for (let i = 0; i < 100 && !view?.me; i++) await sleep(50);
  assert(view?.me && view.hostId === view.me, "Ada should host her room");
  // Bo has a subscription and wasn't capped: the lobby says he was notified.
  assert(notified(view, "Bo") === true, "Bo's invite isn't marked notified " + JSON.stringify(view.invites));

  // Strangers and players without a seat can't invite.
  assert((await dee.call(`/api/rooms/${code}/invites`, "POST", { friends: [bo.id] })).status === 400, "Dee invited a non-friend");
  const unseated = await cy.call(`/api/rooms/${code}/invites`, "POST", { friends: [ada.id] });
  assert(unseated.status === 400, "Cy invited without a seat: " + unseated.status);
  assert((await ada.call(`/api/rooms/BBBB/invites`, "POST", { friends: [cy.id] })).status === 404, "invite into a missing room");

  // Cy's push service says the subscription is gone: the invite still goes through, the row is dropped.
  const r1 = await ada.call(`/api/rooms/${code}/invites`, "POST", { friends: [cy.id] });
  assert(r1.status === 200 && JSON.stringify(r1.body.invited) === JSON.stringify([cy.id]), "invite Cy " + JSON.stringify(r1.body));
  await nextPush("/gone", 0);
  for (let i = 0; i < 100 && !view.invites.some((x) => x.name === "Cy"); i++) await sleep(50);
  // Marked when the push is sent; the push service failing afterwards doesn't change it (best effort).
  assert(notified(view, "Cy") === true, "Cy's invite isn't marked notified " + JSON.stringify(view.invites));
  const cyInvites = (await cy.call("/api/invites")).body.invites;
  assert(cyInvites.length === 1 && cyInvites[0].room === code, "Cy's invite " + JSON.stringify(cyInvites));
  // Inviting someone already invited and open is skipped.
  const again = await ada.call(`/api/rooms/${code}/invites`, "POST", { friends: [cy.id] });
  assert(again.status === 200 && again.body.invited.length === 0, "duplicate invite " + JSON.stringify(again.body));

  // Cy declines: the lobby shows it, and it leaves Cy's list.
  assert((await cy.call(`/api/invites/${cyInvites[0].id}/decline`, "POST")).status === 200, "decline");
  for (let i = 0; i < 100 && !view?.invites?.some((x) => x.name === "Cy" && x.status === "declined"); i++) await sleep(50);
  assert(view.invites.some((x) => x.name === "Cy" && x.status === "declined"), "lobby didn't show the decline " + JSON.stringify(view.invites));
  assert((await cy.call("/api/invites")).body.invites.length === 0, "declined invite still listed");

  // Re-inviting Cy is recorded (Ada's push to Cy is capped for 10 minutes anyway).
  const r2 = await ada.call(`/api/rooms/${code}/invites`, "POST", { friends: [cy.id] });
  assert(r2.status === 200 && r2.body.invited.length === 1, "re-invite Cy " + JSON.stringify(r2.body));
  for (let i = 0; i < 100 && view.invites.find((x) => x.name === "Cy")?.status !== "open"; i++) await sleep(50);
  assert(notified(view, "Cy") === false, "re-invite inside the cap shows as notified");
  // Dee (not capped) invites Cy and Bo after Bo unsubscribes: the 410'd and the deleted subscriptions get nothing.
  for (const f of [bo, cy]) assert((await dee.call("/api/friends", "POST", { code: f.id })).status === 200, `Dee couldn't add ${f.name}`);
  assert((await bo.call("/api/push", "DELETE", { endpoint: subs.bo.endpoint })).status === 200, "unsubscribe");
  const r3 = await dee.call("/api/rooms", "POST", { invite: [bo.id, cy.id] });
  assert(r3.status === 200 && r3.body.invited.length === 2, "Dee invites Bo and Cy " + JSON.stringify(r3.body));
  await sleep(1000);
  assert(hits("/gone").length === 1, `410'd subscription was used again (${hits("/gone").length})`);
  assert(hits("/bo").length === 1, `deleted subscription was used (${hits("/bo").length})`);
  // Neither has a subscription left: no "Notified ✓" in Dee's lobby.
  const deeView = await seatView(dee, r3.body.code);
  assert(notified(deeView, "Bo") === false && notified(deeView, "Cy") === false, "friends without a subscription show as notified " + JSON.stringify(deeView.invites));

  ws.close();
  console.log("INVITES E2E OK");
} catch (e) {
  fail(e.message);
} finally {
  server.close();
}
process.exit(0);
