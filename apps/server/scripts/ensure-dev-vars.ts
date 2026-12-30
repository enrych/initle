// The setup step of `pnpm dev` that gives a checkout its local secrets: writes each signing secret missing from
// .dev.vars (gitignored) as a random value, so players, Solo, the Daily, rooms and sign-in work locally. A secret
// already there is never changed, and none is ever printed.
// Usage, from apps/server: tsx scripts/ensure-dev-vars.ts
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { SIGNING_SECRET_NAMES } from "../src/platform/signing-secret";

const DEV_VARS_FILE = ".dev.vars";
const SECRET_BYTES = 32;
const existing = existsSync(DEV_VARS_FILE) ? readFileSync(DEV_VARS_FILE, "utf8") : "";
const missing = SIGNING_SECRET_NAMES.filter((name) => !new RegExp(`^${name}=`, "m").test(existing));
if (missing.length) {
  const separator = existing && !existing.endsWith("\n") ? "\n" : "";
  const lines = missing.map((name) => `${name}=${randomBytes(SECRET_BYTES).toString("hex")}\n`).join("");
  appendFileSync(DEV_VARS_FILE, separator + lines, { mode: 0o600 });
  console.log(`Added ${missing.join(", ")} to apps/server/${DEV_VARS_FILE}.`);
}
