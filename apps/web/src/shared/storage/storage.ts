/** Every key this app keeps in localStorage starts with this. */
export const STORAGE_PREFIX = "initle:";

// Every catch below is storage that is blocked or unavailable (private mode, previews, a full quota): the app then
// runs without saved state, so a failure reads as "nothing saved".

/** localStorage that never throws. */
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {}
  },
  /** Removes every key `isRemoved` picks. */
  removeWhere(isRemoved: (key: string) => boolean) {
    try {
      const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
      for (const key of keys) if (key !== null && isRemoved(key)) localStorage.removeItem(key);
    } catch {}
  },
  /** Removes every key of this app (STORAGE_PREFIX). */
  removeAll() {
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(STORAGE_PREFIX)) localStorage.removeItem(key);
    } catch {}
  },
};
