// The setup step of `pnpm dev` that gives a fresh checkout its local secrets: writes .dev.vars (gitignored) with a
// random PROGRESS_SECRET when there is none, so Solo, the Daily, rooms and sign-in work locally. An existing file is
// never touched, and the secret is never printed.
// Usage, from apps/server: tsx scripts/ensure-dev-vars.ts
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const DEV_VARS_FILE = ".dev.vars";
const SECRET_BYTES = 32;

try {
  // "wx": created only if missing, in the same call that checks, so an existing file is never overwritten.
  writeFileSync(DEV_VARS_FILE, `PROGRESS_SECRET=${randomBytes(SECRET_BYTES).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
  console.log(`Created apps/server/${DEV_VARS_FILE} with a new PROGRESS_SECRET.`);
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
}
