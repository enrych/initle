import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    // wrangler bundles .sql files as text (src/db.ts imports the migrations); do the same under Vite.
    {
      name: "sql-as-text",
      transform: (code, id) => (id.endsWith(".sql") ? { code: `export default ${JSON.stringify(code)};`, map: null } : null),
    },
    // Real D1 and Durable Object bindings from wrangler.jsonc, run inside workerd.
    cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
