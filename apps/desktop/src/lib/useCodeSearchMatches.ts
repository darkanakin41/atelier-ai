import { useEffect, useState } from "react";
import type { Match, SearchOptions } from "@/lib/codeSearch";
import type { CodeSearchRequest } from "@/lib/codeSearch.worker";
import { createCodeSearchWorker } from "@/lib/codeSearchWorkerFactory";

// CodeViewer's live search runs findMatches off the main thread and bounds
// it with a hard deadline (#412): a pathological regex has catastrophic-
// backtracking worst-case time that no input-length cap can bound (even a
// ~30-character line can hang for tens of seconds), and a runaway `.exec()`
// can't be interrupted from inside its own thread — terminating the worker
// it's running in is the only way to actually cut it off.
//
// A worker is never reused across searches — a fresh one is created per
// effect run and unconditionally terminated in cleanup. Reusing one worker
// across requests was tried and found unsound: only one message listener is
// ever attached at a time, so an earlier (still-running) request's response
// arriving after a newer request had already been dispatched on the same
// worker would land on the newer request's listener, clear the newer
// request's deadline, and leave the newer (possibly pathological) request
// running with no bound at all — exactly the failure this hook exists to
// prevent. One worker per request sidesteps the whole class of bug: nothing
// can ever answer for a request other than the one it was created for.
const SEARCH_TIMEOUT_MS = 300;

export type CodeSearchResult = {
  matches: Match[];
  // The query `matches` actually describes — compare against the `query`
  // you passed in to tell whether `matches` is stale. Deliberately not a
  // separate `pending` boolean: `matches` and the query they describe are
  // set together in one state update, so a caller comparing them can never
  // observe a commit where one has updated and the other hasn't (a boolean
  // set from this hook's own effect necessarily lags one commit behind the
  // render that made `query` change, which produced a real one-tick stale
  // scroll-to-match bug in CodeViewer).
  matchedQuery: string;
};

const EMPTY: CodeSearchResult = { matches: [], matchedQuery: "" };

export function useCodeSearchMatches(lines: string[], query: string, options: SearchOptions): CodeSearchResult {
  const [result, setResult] = useState<CodeSearchResult>(EMPTY);
  const { caseSensitive, regex } = options;

  useEffect(() => {
    // Settles `result` to "no matches for the current query" — used for the
    // empty-query case, a worker that fails to construct, a timeout, and a
    // worker error alike, since none of those leave us knowing the true
    // match set. Bails to the same object when nothing actually changed:
    // setting a new `{ matches: [], matchedQuery: query }` object here
    // unconditionally would re-render every time this effect reruns, and if
    // the caller doesn't memoize `lines` that re-render creates a new
    // `lines` reference, which reruns this very effect — an infinite loop
    // entirely within this hook's own control.
    const clear = () =>
      setResult((prev) => (prev.matchedQuery === query && prev.matches.length === 0 ? prev : { ...EMPTY, matchedQuery: query }));

    if (!query) {
      clear();
      return;
    }

    let worker: Worker;
    try {
      worker = createCodeSearchWorker();
    } catch {
      // Worker construction failing (e.g. a bad chunk in a packaged build)
      // shouldn't turn a keystroke into an uncaught error — degrade to no
      // results, same as a timed-out search.
      clear();
      return;
    }

    const giveUp = () => {
      clearTimeout(deadline);
      worker.terminate();
      clear();
    };

    const deadline = setTimeout(giveUp, SEARCH_TIMEOUT_MS);

    worker.addEventListener("message", (e: MessageEvent<Match[]>) => {
      clearTimeout(deadline);
      worker.terminate();
      setResult({ matches: e.data, matchedQuery: query });
    });
    // A worker module failing to load (bad chunk, CSP) fires `error`, not
    // `message` — without this, that case is indistinguishable from a hang
    // and would just wait out the same deadline with no way to tell them apart.
    worker.addEventListener("error", giveUp);

    const request: CodeSearchRequest = { lines, query, options: { caseSensitive, regex } };
    worker.postMessage(request);

    return () => {
      clearTimeout(deadline);
      worker.terminate();
    };
  }, [lines, query, caseSensitive, regex]);

  return result;
}
