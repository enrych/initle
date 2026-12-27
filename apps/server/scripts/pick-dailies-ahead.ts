// Picks a local D1's Dailies around `--at` (default: now) from its playable initials: the setup step of `pnpm dev` and
// of the e2e Workers (whose calendar stands still at TEST_NOW), where no cron runs the hourly job. It runs the Worker's
// own step, so dates already picked keep their Daily.
// Usage, from apps/server: tsx scripts/pick-dailies-ahead.ts [--persist-to <wrangler's state directory>] [--at <ISO instant>]
import { parseArgs } from "node:util";
import { pickDailiesAhead } from "../src/daily/schedule";
import { withLocalDatabase } from "./local-database";

const { values } = parseArgs({ options: { "persist-to": { type: "string" }, at: { type: "string" } } });
const at = values.at ? Date.parse(values.at) : Date.now();
if (Number.isNaN(at)) throw new Error(`--at ${values.at} is no ISO instant`);
await withLocalDatabase(values["persist-to"], (db) => pickDailiesAhead(db, at));
