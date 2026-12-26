// The names index's import (#189): `pnpm --filter @initle/import run names <step>`. README.md, "Names index", has the steps.
import { seedStep } from "./seed";

const USAGE = `Usage: pnpm --filter @initle/import run names <step>
  seed [--refresh]   the dev and test seed (apps/server/seeds/names.sql), fetched again with --refresh`;

async function main(): Promise<void> {
  const [step, ...flags] = process.argv.slice(2);
  switch (step) {
    case "seed":
      return seedStep({ refresh: flags.includes("--refresh") });
    default:
      throw new Error(USAGE);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
