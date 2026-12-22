// Fetch: each pack's titles from its source (adapters.ts), cached so that building and tuning never fetch again.
import { adapterOf, type LoadOptions } from "./adapters";
import type { Pack } from "./packs";
import "./sources";

export async function fetchStep(packs: Pack[], options: LoadOptions = {}): Promise<void> {
  for (const pack of packs) {
    const adapter = adapterOf(pack);
    const { titles, fetchedAt } = await adapter.load(pack, options);
    const counts = pack.thresholds.map((t) => `≥${t}: ${titles.filter((title) => title.popularity >= t).length}`).join(", ");
    console.log(`${pack.id}: ${titles.length} titles from ${adapter.key} (fetched ${fetchedAt}); by ${adapter.measure}: ${counts}`);
  }
}
