import { useCallback, useEffect, useRef, useState } from "react";

/** Loads `load()` now, again whenever `key` changes, and every `ms`, keeping the last good value when a refresh fails. */
export function usePoll<T>(load: () => Promise<T>, ms: number, key = ""): { data: T | undefined; error: string | undefined; refresh: () => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const loadRef = useRef(load);
  loadRef.current = load;
  const refresh = useCallback(() => {
    loadRef.current().then(
      (v) => {
        setData(v);
        setError(undefined);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, ms);
    return () => clearInterval(t);
  }, [refresh, ms, key]);
  return { data, error, refresh };
}
