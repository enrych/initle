// Accounts: a private, permanent account id (UUIDv7) and the nickname a new player starts with.

/**
 * A UUIDv7 (RFC 9562, section 5.7): 48-bit Unix time in milliseconds, then version 7, the variant bits
 * and 74 random bits. Ids made in a later millisecond sort after earlier ones (no counter within one ms).
 */
export function uuidv7(ms: number = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let t = ms;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = (b[6]! & 0x0f) | 0x70; // version 7
  b[8] = (b[8]! & 0x3f) | 0x80; // variant 10
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The Unix ms timestamp inside a UUIDv7. */
export const uuidv7Time = (id: string): number => parseInt(id.replace(/-/g, "").slice(0, 12), 16);

const ADJ = ["Sneaky", "Swift", "Lucky", "Clever", "Brave", "Fuzzy", "Witty", "Sly", "Jolly", "Cosmic", "Spicy", "Sunny", "Quiet", "Wild", "Bold"];
const NOUN = ["Otter", "Panda", "Falcon", "Mango", "Tiger", "Koala", "Comet", "Pickle", "Raven", "Lemur", "Badger", "Walrus", "Yak", "Gecko", "Moose"];

/** A ready-made nickname (max 13 chars) so new players can start in one tap; they can still edit it. */
export function suggestName(): string {
  const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
  return `${pick(ADJ)} ${pick(NOUN)}`;
}
