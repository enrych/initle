import { defineConfig } from "drizzle-kit";

// Drizzle Studio on the production D1 (`pnpm db:studio`). D1 has no wire protocol, so the studio reaches it through
// Cloudflare's HTTP API with a token. Migrations stay hand-written SQL (apps/server/migrations, #147): only `studio`
// uses this file.
const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (see the README's "Browsing the database").`);
  return value;
};

export default defineConfig({
  dialect: "sqlite",
  driver: "d1-http",
  schema: "./src/schema.ts",
  dbCredentials: {
    accountId: required("CLOUDFLARE_ACCOUNT_ID"),
    databaseId: required("CLOUDFLARE_D1_DATABASE_ID"),
    token: required("CLOUDFLARE_D1_TOKEN"),
  },
});
