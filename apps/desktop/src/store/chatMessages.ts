import { createKeyedBoundedListStore } from "@/lib/keyedBoundedListStore";
import type { ChatMessageRecord } from "@/lib/chatEvents";

// Chat-mode transcript, keyed by session id — one tauri-plugin-store JSON
// file, no backend/DB (see the chat-session-mode design note: desktop-local
// only). Reuses the same bounded-list factory as recentFiles/sessionMru
// rather than a bespoke persistence layer.
//
// The factory prepends (newest-first, capped, deduped by id) — callers that
// want chronological order render `[...records].reverse()` rather than this
// store re-sorting on every read.
// Generous rather than a true cap — long-running sessions should keep their
// history, this just bounds worst-case file size.
const MAX_MESSAGES = 2000;

export const useChatMessages = createKeyedBoundedListStore<ChatMessageRecord, "messages", "record">({
  entriesField: "messages",
  addMethod: "record",
  fileName: "chat-messages.json",
  storageKey: "sessions",
  max: MAX_MESSAGES,
  dedupeKey: (m) => m.id,
});

/**
 * Records a whole batch (given oldest-first) in one pass — the same end state
 * as calling `record` per item, but without the per-item O(n) prepend and
 * per-item full-map disk write that make a several-hundred-line transcript
 * backfill quadratic and write the entire file hundreds of times.
 */
export function recordChatMessages(sessionId: string, records: ChatMessageRecord[]): void {
  if (!records.length) return;
  const all = useChatMessages.getState().messages;
  const existing = all[sessionId] ?? [];

  // Newest-first, matching the store's own ordering; for duplicate ids the
  // latest occurrence wins and sits at the head, exactly as repeated
  // `record` calls would leave them.
  const batch: ChatMessageRecord[] = [];
  const seen = new Set<string>();
  for (let i = records.length - 1; i >= 0; i--) {
    if (seen.has(records[i].id)) continue;
    seen.add(records[i].id);
    batch.push(records[i]);
  }
  const merged = batch.concat(existing.filter((m) => !seen.has(m.id))).slice(0, MAX_MESSAGES);

  // The store's own `record` owns the LazyStore handle, so the batch is
  // applied without persisting and its head is then pushed through `record`
  // — one prepend, one write, and no second handle on the same file.
  useChatMessages.setState({ messages: { ...all, [sessionId]: merged.slice(1) } });
  useChatMessages.getState().record(sessionId, merged[0]);
}

/** Chronological (oldest-first) records for one session — the shape every render site wants. */
export function chatMessagesFor(sessionId: string): ChatMessageRecord[] {
  const all = useChatMessages.getState().messages[sessionId] ?? [];
  return [...all].reverse();
}
