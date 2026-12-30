import { useCallback, useSyncExternalStore } from "react";

// Unlike useState, these values outlive the panel that shows them, so switching tabs or bills doesn't lose
// unsent work, and a request that finishes in the meantime still has somewhere to put its result.
const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();

/** IDs of answers that arrived, or "error", since the case's questions were last open. */
export const NO_NEWS: string[] = [];

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Like useState, but kept under a key until the page is closed. `initial` must be the same value on every render. */
export function useKept<T>(key: string, initial: T): [T, (next: T | ((old: T) => T)) => void] {
  const value = useSyncExternalStore(subscribe, () => (kept.has(key) ? (kept.get(key) as T) : initial), () => initial);
  const set = useCallback((next: T | ((old: T) => T)) => {
    const old = kept.has(key) ? (kept.get(key) as T) : initial;
    kept.set(key, typeof next === "function" ? (next as (old: T) => T)(old) : next);
    listeners.forEach((listener) => listener());
  }, [key, initial]);
  return [value, set];
}

/** Drops everything kept for a deleted case. */
export function forget(caseId: string): void {
  for (const key of [...kept.keys()]) if (key.startsWith(`${caseId}/`)) kept.delete(key);
}
