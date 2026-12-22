// Where a pack's titles come from. Each source adapter declares its key and registers itself (sources.ts loads them
// all); a pack names its adapter in packs.ts.
import type { Pack } from "./packs";
import type { LoadedTitles } from "./title";

export type LoadOptions = {
  /** Fetch down to this popularity instead of the adapter's floor. */
  floor?: number;
  /** Fetch again, ignoring what is cached. */
  refresh?: boolean;
};

export type SourceAdapter = {
  key: Pack["source"]["adapter"];
  /** What its popularity counts, for messages: "sitelinks", "votes". */
  measure: string;
  /** The lowest popularity it fetches by default: titles from here up are imported. */
  floor: number;
  load: (pack: Pack, options: LoadOptions) => Promise<LoadedTitles>;
};

const adapters = new Map<string, SourceAdapter>();

export function registerAdapter(adapter: SourceAdapter): void {
  if (adapters.has(adapter.key)) throw new Error(`Source adapter "${adapter.key}" is registered twice.`);
  adapters.set(adapter.key, adapter);
}

/** The adapter a pack loads its titles with. */
export function adapterOf(pack: Pack): SourceAdapter {
  const adapter = adapters.get(pack.source.adapter);
  if (!adapter) throw new Error(`No source adapter "${pack.source.adapter}" (pack ${pack.id}).`);
  return adapter;
}
