import { findMatches, type Match, type SearchOptions } from "@/lib/codeSearch";

// Runs findMatches off the main thread so a pathological regex (#412) can be
// bounded by CodeViewer terminating this worker after a deadline, instead of
// freezing the UI — a runaway `.exec()` cannot be interrupted from inside
// the thread it's running on, so the only way to cut it off is externally.
export type CodeSearchRequest = {
  lines: string[];
  query: string;
  options: SearchOptions;
};

self.onmessage = (e: MessageEvent<CodeSearchRequest>) => {
  const { lines, query, options } = e.data;
  const matches: Match[] = findMatches(lines, query, options);
  (self as unknown as Worker).postMessage(matches);
};
