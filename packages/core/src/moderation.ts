import { CONFIG } from "./config";
import { stripDiacritics } from "./text";

// Compact blocklist for player names. Keys are compared after normalization (lowercase, no punctuation/diacritics).
const BLOCKED = new Set([
  "fuck", "fucking", "fucker", "motherfucker", "shit", "bullshit", "bitch", "bastard", "cunt", "dick",
  "cock", "pussy", "asshole", "arsehole", "slut", "whore", "fag", "faggot", "nigger", "nigga", "retard",
  "twat", "wanker", "rape", "rapist", "porn", "nazi", "chutiya", "madarchod", "bhenchod", "behenchod",
  "bsdk", "gandu", "randi", "bhosdike",
]);

export type TextCheck = { ok: true; text: string } | { ok: false; message: string };

export function checkName(raw: string): TextCheck {
  const text = cleanText(raw).slice(0, CONFIG.NAME_MAX);
  if (!text) return { ok: false, message: "Pick a name." };
  if (containsBlocked(text)) return { ok: false, message: "Pick a different name." };
  return { ok: true, text };
}

function cleanText(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
}

function containsBlocked(text: string): boolean {
  return text
    .split(/\s+/)
    .map(blocklistKey)
    .some((key) => BLOCKED.has(key) || (key.endsWith("s") && BLOCKED.has(key.slice(0, -1))));
}

/** A word as the blocklist spells it: lowercase letters and digits, no diacritics. */
function blocklistKey(word: string): string {
  return stripDiacritics(word)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}
