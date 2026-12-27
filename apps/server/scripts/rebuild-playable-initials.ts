// Builds a local D1's playable initials from the names seed just loaded into it: the setup step of `pnpm dev` and of
// the e2e Workers, where no cron runs the hourly job. It runs the Worker's own rebuild, so a rebuild already done is
// left alone. Usage, from apps/server: tsx scripts/rebuild-playable-initials.ts [--persist-to <wrangler's state directory>]
import { parseArgs } from "node:util";
import { getPlatformProxy } from "wrangler";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";

/** Where wrangler keeps local state inside the directory its --persist-to names. */
const STATE_VERSION_DIRECTORY = "v3";

const { values } = parseArgs({ options: { "persist-to": { type: "string" } } });
const persist = values["persist-to"] ? { path: `${values["persist-to"]}/${STATE_VERSION_DIRECTORY}` } : true;
// wrangler warns here that the Room Durable Object isn't exported: this proxy has the bindings without the Worker,
// and only the database is used.
const local = await getPlatformProxy<{ DB: D1Database }>({ configPath: "wrangler.jsonc", persist });
try {
  const playable = await rebuildPlayableInitialsIfAsked(local.env.DB, Date.now());
  if (playable === 0) throw new Error("No initials are playable: is the names seed (seeds/names.sql) loaded?");
} finally {
  await local.dispose();
}
