import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const run = (...args: string[]) => spawnSync(join(ROOT, "node_modules", ".bin", "tsx"), [join(ROOT, "src", "cli.ts"), ...args], { encoding: "utf8" });

describe("the command line", () => {
  it.each([
    ["build", "all", "--threshold", "abc"],
    ["build", "all", "--limit", "0"],
    ["build", "all", "--limit", "2.5"],
    ["fetch", "all", "--floor", "3x"],
  ])("refuses a bad number: %s %s %s %s", (...args) => {
    const result = run(...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${args[2]} takes a whole number of 1 or more, not "${args[3]}".`);
  });
});
