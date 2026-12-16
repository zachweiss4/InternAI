// A small in-memory cache with a time limit and a size limit.  It lives in one
// server instance: a different instance, or a restart, starts empty.

export interface TtlCache<V> {
  /** The stored value and how long ago it was stored; undefined when absent or expired. */
  get(key: string): { value: V; ageMs: number } | undefined;
  /** Store a value; at the size limit the oldest entry is evicted. */
  set(key: string, value: V): void;
  size(): number;
  clear(): void;
}

export function createTtlCache<V>(options: {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}): TtlCache<V> {
  const now = options.now ?? Date.now;
  // Map keeps insertion order, so the first key is always the oldest entry.
  const entries = new Map<string, { value: V; storedAt: number }>();

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      const ageMs = now() - entry.storedAt;
      if (ageMs >= options.ttlMs) {
        entries.delete(key);
        return undefined;
      }
      return { value: entry.value, ageMs };
    },
    set(key, value) {
      entries.delete(key);
      while (entries.size >= options.maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
      entries.set(key, { value, storedAt: now() });
    },
    size: () => entries.size,
    clear: () => entries.clear(),
  };
}
