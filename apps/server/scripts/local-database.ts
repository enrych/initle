// A local D1 for the setup scripts of `pnpm dev` and the e2e Workers, which run the Worker's own steps where no cron
// runs them.
import { getPlatformProxy } from "wrangler";

/** Where wrangler keeps local state inside the directory its --persist-to names. */
const STATE_VERSION_DIRECTORY = "v3";

/** Runs `use` on the local D1 kept under `persistTo` (wrangler's --persist-to), or wrangler's default one. */
export async function withLocalDatabase<T>(persistTo: string | undefined, use: (db: D1Database) => Promise<T>): Promise<T> {
  const persist = persistTo ? { path: `${persistTo}/${STATE_VERSION_DIRECTORY}` } : true;
  // wrangler warns here that the Room Durable Object isn't exported: this proxy has the bindings without the Worker,
  // and only the database is used.
  const local = await getPlatformProxy<{ DB: D1Database }>({ configPath: "wrangler.jsonc", persist });
  try {
    return await use(local.env.DB);
  } finally {
    await local.dispose();
  }
}
