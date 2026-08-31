import { findMatches, type Match, type SearchOptions } from "@/lib/codeSearch";

// Runs findMatches off the main thread so a pathological regex (#412) can be
// bounded by CodeViewer terminating this worker after a deadline, instead of
// freezing the UI — a runaway `.exec()` cannot be interrupted from inside
// the thread it's running on, so the only way to cut it off is externally.
//
// `content` is sent as a single string, split into lines here rather than in
// the caller (#423): a string clones far cheaper via postMessage's implicit
// structured clone than an array of every line in the file, so that clone
// doesn't itself eat into the deadline the search is supposed to be bounded
// by.
export type CodeSearchRequest = {
  content: string;
  query: string;
  options: SearchOptions;
};

export type CodeSearchResponse = { type: "ready" } | { type: "result"; matches: Match[] };

self.onmessage = (e: MessageEvent<CodeSearchRequest>) => {
  const { content, query, options } = e.data;
  const matches: Match[] = findMatches(content.split("\n"), query, options);
  const response: CodeSearchResponse = { type: "result", matches };
  (self as unknown as Worker).postMessage(response);
};

// Posted as soon as this module finishes initializing, so the caller can
// start its deadline once the worker is actually ready to search rather than
// at dispatch time — otherwise the deadline also has to cover module
// fetch/compile/instantiate, which isn't the thing it's meant to bound (#423).
(self as unknown as Worker).postMessage({ type: "ready" } satisfies CodeSearchResponse);
