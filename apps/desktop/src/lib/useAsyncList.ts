import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncListStatus = "loading" | "error" | "ready";

export type AsyncListResult<T> = {
  data: T[];
  status: AsyncListStatus;
  error: unknown;
  reload: () => void;
};

export type UseAsyncListOptions<T> = {
  // Values that should trigger a re-fetch when they change (e.g. a client
  // instance tied to a changing backend URL) — same contract as useEffect's deps.
  deps?: readonly unknown[];
  // Called with the settled rows ([] on error) once a fetch resolves — lets a
  // caller chain dependent work (e.g. resolving per-item detail) off this hook
  // instead of re-deriving "did the list just finish loading?" in its own effect.
  onSettled?: (data: T[]) => void;
};

export function useAsyncList<T>(
  fetcher: () => Promise<T[]>,
  options: UseAsyncListOptions<T> = {},
): AsyncListResult<T> {
  const { deps = [], onSettled } = options;
  const [data, setData] = useState<T[]>([]);
  const [status, setStatus] = useState<AsyncListStatus>("loading");
  const [error, setError] = useState<unknown>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const requestId = useRef(0);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(() => {
    const id = ++requestId.current;
    setStatus("loading");
    setError(null);
    fetcherRef
      .current()
      .then((rows) => {
        if (id !== requestId.current || !mountedRef.current) return;
        setData(rows);
        setStatus("ready");
        onSettledRef.current?.(rows);
      })
      .catch((e) => {
        if (id !== requestId.current || !mountedRef.current) return;
        setError(e);
        setStatus("error");
        onSettledRef.current?.([]);
      });
  }, []);

  useEffect(load, [...deps, load]);

  return { data, status, error, reload: load };
}
