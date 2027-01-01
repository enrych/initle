// Production D1 through Cloudflare's query API: statements sent in one request run as one transaction, in order, and
// none takes effect if one fails. Unlike `wrangler d1 execute --file`, which goes through D1's import path and locks the
// database while it runs, it leaves live requests served. Credentials come from the repo root's .env (the same three
// as Drizzle Studio's), never from code.
import { existsSync } from "node:fs";
import { join } from "node:path";

const ROOT_ENV = join(import.meta.dirname, "..", "..", "..", ".env");
const API = "https://api.cloudflare.com/client/v4";
const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_TEXT_SHOWN = 500;

type Credentials = { accountId: string; databaseId: string; token: string };

/**
 * Run the statements in one batch, one transaction. Not retried: a request that times out may still have committed,
 * so the caller's statements must be safe to run again, and the person runs them again.
 */
export async function runBatch(statements: string[]): Promise<void> {
  const { accountId, databaseId, token } = readCredentials();
  const response = await fetch(`${API}/accounts/${accountId}/d1/database/${databaseId}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ batch: statements.map((sql) => ({ sql })) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const answer = await response.text();
  if (!response.ok) throw new Error(`D1 write failed (HTTP ${response.status}): ${answer.slice(0, ERROR_TEXT_SHOWN)}`);
}

function readCredentials(): Credentials {
  if (existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);
  return { accountId: required("CLOUDFLARE_ACCOUNT_ID"), databaseId: required("CLOUDFLARE_D1_DATABASE_ID"), token: required("CLOUDFLARE_D1_TOKEN") };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in the repo root's .env (.env.example lists it).`);
  return value;
}
