// The per-isolate caches: each entry is fresh for `ttlMs`, at most `maxEntries` are kept, and the least recently used
// goes first. Per isolate only: every Worker instance keeps its own copy.
import { setBounded } from "@initle/core";

type Entry<V> = { value: V; at: number };

export class TtlCache<K, V> {
  private readonly entries = new Map<K, Entry<V>>();
  private readonly loading = new Map<K, Promise<V>>();

  constructor(private readonly options: { ttlMs: number; maxEntries: number }) {}

  /** The value if it is fresh (and it becomes the most recently used), else undefined. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry || Date.now() - entry.at >= this.options.ttlMs) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** The value however old it is: a fallback when loading it again failed. */
  getStale(key: K): V | undefined {
    return this.entries.get(key)?.value;
  }

  set(key: K, value: V): void {
    setBounded(this.entries, key, { value, at: Date.now() }, this.options.maxEntries);
  }

  /**
   * The fresh value, or `load`'s result (stored). Concurrent misses for one key share one load. `reload`: skip the
   * fresh value and load now.
   */
  getOrLoad(key: K, load: () => Promise<V>, { reload = false } = {}): Promise<V> {
    const fresh = reload ? undefined : this.get(key);
    if (fresh !== undefined) return Promise.resolve(fresh);
    const inFlight = this.loading.get(key);
    if (inFlight) return inFlight;
    const loaded = load()
      .then((value) => (this.set(key, value), value))
      .finally(() => this.loading.delete(key));
    this.loading.set(key, loaded);
    return loaded;
  }

  delete(key: K): void {
    this.entries.delete(key);
  }

  /** Remove every entry whose value matches. */
  deleteWhere(matches: (value: V) => boolean): void {
    for (const [key, entry] of this.entries) if (matches(entry.value)) this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  /** Whether `key` has an entry, fresh or not. */
  has(key: K): boolean {
    return this.entries.has(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
