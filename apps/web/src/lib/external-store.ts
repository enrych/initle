import { useSyncExternalStore } from "react";

/** A value outside React that components re-render on: read it, replace it, or say that what it depends on changed. */
export type ExternalStore<T> = {
  get(): T;
  set(value: T): void;
  /** Re-renders subscribers whose snapshot reads state this store doesn't hold (a browser permission, say). */
  notify(): void;
  subscribe(listener: () => void): () => void;
};

export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    get: () => value,
    set(next) {
      value = next;
      notify();
    },
    notify,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export function useExternalStore<T>(store: ExternalStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
