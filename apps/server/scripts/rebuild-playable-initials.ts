// Builds a local D1's playable initials from the names seed just loaded into it: the setup step of `pnpm dev` and of
// the e2e Workers, where no cron runs the hourly job. It runs the Worker's own rebuild, so a rebuild already done is
// left alone. Usage, from apps/server: tsx scripts/rebuild-playable-initials.ts [--persist-to <wrangler's state directory>]
import { parseArgs } from "node:util";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";
import { withLocalDatabase } from "./local-database";

const { values } = parseArgs({ options: { "persist-to": { type: "string" } } });
const playable = await withLocalDatabase(values["persist-to"], (db) => rebuildPlayableInitialsIfAsked(db, Date.now()));
if (playable === 0) throw new Error("No initials are playable: is the names seed (seeds/names.sql) loaded?");
