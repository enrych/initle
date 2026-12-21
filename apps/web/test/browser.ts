import { vi } from "vitest";

/** A Storage kept in memory: Node has no localStorage or sessionStorage of its own to rely on. */
export class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
}

/** Fresh browser storage, a page location and a plain desktop browser for one test. */
export function stubBrowser(origin = "https://initle.test") {
  const url = new URL(`${origin}/`);
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("navigator", { userAgent: "test", platform: "test", maxTouchPoints: 0 });
  vi.stubGlobal("location", { origin: url.origin, host: url.host, protocol: url.protocol, pathname: "/", search: "", hash: "", href: url.href });
}
