import { listen } from "@tauri-apps/api/event";

function subscribeByField<T>(
  event: string,
  matchValue: string,
  keyOf: (payload: T) => string,
  onMatch: (payload: T) => void,
): () => void {
  let off: (() => void) | undefined;
  let cancelled = false;
  listen<T>(event, (e) => {
    if (keyOf(e.payload) === matchValue) onMatch(e.payload);
  }).then((fn) => {
    if (cancelled) fn();
    else off = fn;
  });
  return () => {
    cancelled = true;
    off?.();
  };
}

export function subscribeById<TPayload extends { id: string }>(
  event: string,
  id: string,
  onMatch: (payload: TPayload) => void,
): () => void {
  return subscribeByField<TPayload>(event, id, (p) => p.id, onMatch);
}

export function subscribeByPaneId<TPayload extends { paneId: string }>(
  event: string,
  paneId: string,
  onMatch: (payload: TPayload) => void,
): () => void {
  return subscribeByField<TPayload>(event, paneId, (p) => p.paneId, onMatch);
}
