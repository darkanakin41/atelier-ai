// Isolated in its own module so tests can `vi.mock` this file and never need
// to transform the `new Worker(new URL(...))` bundler-syntax below — Vite's
// static worker-detection on that pattern doesn't play well with vitest's
// (non-bundling) transform pipeline.
export function createCodeSearchWorker(): Worker {
  return new Worker(new URL("./codeSearch.worker.ts", import.meta.url), { type: "module" });
}
