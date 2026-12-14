import { useEffect, useState } from "react";

export function useStoredColumns<T>(key: string, read: (key: string) => T) {
  const [state, setState] = useState(() => ({ key, value: read(key) }));
  // A key change must load its own value before anything can be persisted.
  if (state.key !== key) setState({ key, value: read(key) });
  useEffect(() => {
    if (state.key !== key) return;
    try { localStorage.setItem(key, JSON.stringify(state.value)); } catch { /* Storage may be unavailable. */ }
  }, [key, state]);
  const setValue = (next: T | ((current: T) => T)) => setState((current) => ({ key, value: typeof next === "function" ? (next as (current: T) => T)(current.value) : next }));
  return [state.value, setValue] as const;
}
