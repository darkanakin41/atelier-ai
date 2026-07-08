import { listen } from "@tauri-apps/api/event";

export function subscribeById<TPayload extends { id: string }>(
  event: string,
  id: string,
  onMatch: (payload: TPayload) => void,
): () => void {
  let off: (() => void) | undefined;
  let cancelled = false;
  listen<TPayload>(event, (e) => {
    if (e.payload.id === id) onMatch(e.payload);
  }).then((fn) => {
    if (cancelled) fn();
    else off = fn;
  });
  return () => {
    cancelled = true;
    off?.();
  };
}
