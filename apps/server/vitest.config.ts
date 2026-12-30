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
      cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" }, miniflare: { bindings: { TEST_MIGRATIONS: migrations, TEST_NAMES_SEED: namesSeed, PLAYER_TOKEN_SECRET: "test-player-token-secret" } } }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"] },
  };
});
