import { AVATARS, pick, randomHex, suggestName } from "@initle/core/client";
import { store } from "../storage/storage";

/**
 * `token`: the one the server signed for this device's player (a JWT), once it has handed one over; until then, a
 * random one the device made itself, which the server answers by making a player and handing its token back.
 */
export type Identity = { token: string; name: string; avatar: string };

export const IDENTITY_KEY = "initle:identity";
const TOKEN_BYTES = 18;
const TOKEN_MIN_LENGTH = 16;

// The service worker can't read localStorage but needs the token to decline an invite from a notification, so the
// token is mirrored into IndexedDB. public/sw.js reads these same names.
const MIRROR_DB = "initle";
const MIRROR_DB_VERSION = 1;
const MIRROR_STORE = "kv";
const MIRROR_TOKEN_KEY = "token";

const newToken = () => randomHex(TOKEN_BYTES);

/** This device's identity. A missing or unusable saved value is replaced once and saved, so it never changes between calls. */
export function getIdentity(): Identity {
  const saved = store.get<Partial<Identity>>(IDENTITY_KEY, {});
  const identity = repairIdentity(saved);
  if (identity.token !== saved.token || identity.name !== saved.name || identity.avatar !== saved.avatar) save(identity);
  return identity;
}

function repairIdentity(saved: Partial<Identity>): Identity {
  return {
    token: saved.token && saved.token.length >= TOKEN_MIN_LENGTH ? saved.token : newToken(),
    name: saved.name ?? "",
    avatar: saved.avatar && (AVATARS as readonly string[]).includes(saved.avatar) ? saved.avatar : pick(AVATARS),
  };
}

export function saveIdentity(patch: Partial<Omit<Identity, "token">>): Identity {
  const next = { ...getIdentity(), ...patch };
  save(next);
  return next;
}

/** A brand-new guest on this device: a new token of its own, a new name and avatar. */
export function resetIdentity(): Identity {
  const identity: Identity = { token: newToken(), name: suggestName(), avatar: pick(AVATARS) };
  save(identity);
  return identity;
}

/**
 * The server handed back `handed` for a request sent with `sent`: this device plays as that player from now on. Not
 * when the device has moved on from `sent` meanwhile (signed out, or deleted its account): then it belongs to no one here.
 */
export function adoptToken(sent: string, handed: string) {
  const identity = getIdentity();
  if (identity.token === sent && handed !== sent) save({ ...identity, token: handed });
}

/** Whether the server has signed this device's token yet: a signed token is a JWT, three parts joined by dots. */
export const hasServerToken = () => getIdentity().token.includes(".");

function save(identity: Identity) {
  store.set(IDENTITY_KEY, identity);
  mirrorToken(identity.token);
}

/** Best effort: without IndexedDB (private mode, old browsers) a notification's Decline does nothing. */
export function mirrorToken(token: string) {
  try {
    const open = indexedDB.open(MIRROR_DB, MIRROR_DB_VERSION);
    open.onupgradeneeded = () => open.result.createObjectStore(MIRROR_STORE);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(MIRROR_STORE, "readwrite");
      tx.objectStore(MIRROR_STORE).put(token, MIRROR_TOKEN_KEY);
      tx.oncomplete = tx.onerror = () => db.close();
    };
  } catch {}
}

/** A ready-made nickname (shared with the server, which names players it creates itself). */
export { suggestName };
