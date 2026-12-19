import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // The same migrations/ the deploy applies; test/setup.ts applies them to the test D1.
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      // Real D1 and Durable Object bindings from wrangler.jsonc, run inside workerd.
      cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" }, miniflare: { bindings: { TEST_MIGRATIONS: migrations } } }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"] },
  };
});
