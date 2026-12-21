import { defineConfig } from "vitest/config";

export default defineConfig({
  // A zone with a DST change, so day and midnight maths are tested against a real local clock.
  test: { include: ["test/**/*.test.ts"], env: { TZ: "America/New_York" } },
});
