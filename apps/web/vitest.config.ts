import { defineConfig } from "vitest/config";

export default defineConfig({
  // A zone with a DST change, so day and midnight maths are tested against a real local clock.
  // testTimeout: tests that reload modules are slow on a busy machine.
  test: { include: ["test/**/*.test.{ts,tsx}"], env: { TZ: "America/New_York" }, testTimeout: 20_000 },
});
