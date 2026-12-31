import { readFile } from "node:fs/promises";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // The same migrations/ the deploy applies; test/setup.ts applies them to the test D1.
  const migrations = await readD1Migrations("./migrations");
  // The names seed that dev and e2e load: test/names-seed.test.ts checks it against core's rules.
  const namesSeed = await readFile("./seeds/names.sql", "utf8");
  return {
    plugins: [
      // Real D1 and Durable Object bindings from wrangler.jsonc, run inside workerd.
      // MIGRATION_DB: a second D1 that test/migration-0031.test.ts migrates step by step.
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, TEST_NAMES_SEED: namesSeed, PLAYER_TOKEN_SECRET: "test-player-token-secret" }, d1Databases: ["MIGRATION_DB"] },
      }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"] },
  };
});
