import { useCallback, useEffect, useRef, useState } from "react";
import { unreachableReason } from "@/lib/useMachineReachability";
import { withTimeout } from "@/lib/withTimeout";

const QUERY_TIMEOUT_MS = 30_000;

type State<T> =
  | { status: "loading"; data?: undefined; error?: undefined }
  | { status: "ready"; data: T; error?: undefined }
  | { status: "error"; data?: undefined; error: string };

// One read about a machine (undefined host = this machine). Switching host
// reads again, and a late answer for the previous host is dropped.
export function useMachineQuery<T>(host: string | undefined, fetcher: (host: string | undefined) => Promise<T>) {
  const [state, setState] = useState<State<T>>({ status: "loading" });
  const request = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const load = useCallback(() => {
    const id = ++request.current;
    setState({ status: "loading" });
    withTimeout(fetcherRef.current(host), QUERY_TIMEOUT_MS)
      .then((data) => {
        if (id === request.current) setState({ status: "ready", data });
      })
      .catch((err: unknown) => {
        if (id === request.current) setState({ status: "error", error: unreachableReason(err) });
      });
  }, [host]);

  useEffect(() => {
    load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  return { ...state, reload: load };
}
