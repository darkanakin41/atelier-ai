import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";

// Returns a runner that toasts a failed action with a Retry button. Retry
// calls the latest `retry` (so it re-reads current form state rather than a
// stale closure) and is a no-op once `canRetry` is false or the caller has
// unmounted — e.g. the form was closed after the failure.
export function useRetryToast(retry: () => unknown, canRetry: boolean) {
  const latest = useRef({ retry, canRetry });
  useLayoutEffect(() => {
    latest.current = { retry, canRetry };
  });
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback(async <T,>(action: () => Promise<T>, errorMessage: string): Promise<T | undefined> => {
    try {
      return await action();
    } catch (e) {
      console.error(errorMessage, e);
      toast.error(errorMessage, {
        description: parseError(e),
        action: {
          label: "Retry",
          onClick: () => {
            if (mounted.current && latest.current.canRetry) void latest.current.retry();
          },
        },
      });
      return undefined;
    }
  }, []);
}
