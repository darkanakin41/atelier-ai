import { useEffect, useState } from "react";
import type { Match, SearchOptions } from "@/lib/codeSearch";
import type { CodeSearchRequest, CodeSearchResponse } from "@/lib/codeSearch.worker";
import { createCodeSearchWorker } from "@/lib/codeSearchWorkerFactory";

// CodeViewer's live search runs findMatches off the main thread and bounds
// it with a hard deadline (#412): a pathological regex has catastrophic-
// backtracking worst-case time that no input-length cap can bound (even a
// ~30-character line can hang for tens of seconds), and a runaway `.exec()`
// can't be interrupted from inside its own thread — terminating the worker
// it's running in is the only way to actually cut it off.
//
// The 300ms deadline only starts once the worker signals it's ready (#423) —
// it bounds the search itself, not the module fetch/compile/instantiate that
// happens before the worker can even receive a request. A separate, longer
// watchdog covers the ready wait itself, so a worker that never becomes
// ready (a stalled chunk fetch that never fires `error`) still can't hang
// a search forever.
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
const READY_TIMEOUT_MS = 2000;

export type CodeSearchStatus = "ok" | "timeout" | "failed";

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
  // `ok` covers a genuine (possibly empty) result. `timeout`/`failed` mean
  // the search never actually ran to completion — `matches` is `[]` in both
  // cases, same as a real no-match search, but callers that want to tell
  // "we gave up" apart from "we looked and found nothing" (#423) should
  // branch on this instead of `matches.length`.
  status: CodeSearchStatus;
};

const EMPTY: CodeSearchResult = { matches: [], matchedQuery: "", status: "ok" };

export function useCodeSearchMatches(content: string, query: string, options: SearchOptions): CodeSearchResult {
  const [result, setResult] = useState<CodeSearchResult>(EMPTY);
  const { caseSensitive, regex } = options;

  useEffect(() => {
    const clear = (status: CodeSearchStatus) =>
      setResult((prev) =>
        prev.matchedQuery === query && prev.matches.length === 0 && prev.status === status
          ? prev
          : { matches: [], matchedQuery: query, status },
      );

    if (!query) {
      clear("ok");
      return;
    }

    let worker: Worker;
    try {
      worker = createCodeSearchWorker();
    } catch {
      // Worker construction failing (e.g. a bad chunk in a packaged build)
      // shouldn't turn a keystroke into an uncaught error — degrade to no
      // results, distinguishable from a real empty result via `status`.
      clear("failed");
      return;
    }

    // Exactly one of "waiting for ready" and "waiting for a result" is ever
    // in flight, so a single timer slot covers both stages.
    let timer: ReturnType<typeof setTimeout>;

    const giveUp = (status: Exclude<CodeSearchStatus, "ok">) => {
      clearTimeout(timer);
      worker.terminate();
      clear(status);
    };

    timer = setTimeout(() => giveUp("failed"), READY_TIMEOUT_MS);

    worker.addEventListener("message", (e: MessageEvent<CodeSearchResponse>) => {
      if (e.data.type === "ready") {
        clearTimeout(timer);
        const request: CodeSearchRequest = { content, query, options: { caseSensitive, regex } };
        worker.postMessage(request);
        timer = setTimeout(() => giveUp("timeout"), SEARCH_TIMEOUT_MS);
        return;
      }
      clearTimeout(timer);
      worker.terminate();
      setResult({ matches: e.data.matches, matchedQuery: query, status: "ok" });
    });
    // A worker module failing to load (bad chunk, CSP) fires `error`, not
    // `message` — without this, that case is indistinguishable from a hang
    // and would just wait out the same deadline with no way to tell them apart.
    worker.addEventListener("error", () => giveUp("failed"));

    return () => {
      clearTimeout(timer);
      worker.terminate();
    };
  }, [content, query, caseSensitive, regex]);

  return result;
}
