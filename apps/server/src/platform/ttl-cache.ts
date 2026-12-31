// The per-isolate caches: each entry is fresh for `ttlMs`, at most `maxEntries` are kept, and the least recently used
// goes first. Per isolate only: every Worker instance keeps its own copy.

type Entry<V> = { value: V; at: number; weight: number };

type CacheOptions<V> = {
  ttlMs: number;
  maxEntries: number;
  /** Also keep the values' total weight (`of` each) at most `max`: for values whose size varies by far. */
  weight?: { of: (value: V) => number; max: number };
};

export class TtlCache<K, V> {
  private readonly entries = new Map<K, Entry<V>>();
  private readonly loading = new Map<K, Promise<V>>();
  private totalWeight = 0;

  constructor(private readonly options: CacheOptions<V>) {}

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

  /** Store `value` as the most recently used, dropping the least recently used beyond the limits; one heavier than its limit alone is not kept. */
  set(key: K, value: V): void {
    this.delete(key);
    const weight = this.options.weight?.of(value) ?? 0;
    const maxWeight = this.options.weight?.max ?? Infinity;
    if (weight > maxWeight) return;
    this.entries.set(key, { value, at: Date.now(), weight });
    this.totalWeight += weight;
    while (this.entries.size > this.options.maxEntries || this.totalWeight > maxWeight) this.delete(this.entries.keys().next().value!);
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

  /** Whether a getOrLoad of `key` is under way. */
  isLoading(key: K): boolean {
    return this.loading.has(key);
  }

  delete(key: K): void {
    this.totalWeight -= this.entries.get(key)?.weight ?? 0;
    this.entries.delete(key);
  }

  /** Remove every entry whose value matches. */
  deleteWhere(matches: (value: V) => boolean): void {
    for (const [key, entry] of this.entries) if (matches(entry.value)) this.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.totalWeight = 0;
  }

  /** Whether `key` has an entry, fresh or not. */
  has(key: K): boolean {
    return this.entries.has(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
