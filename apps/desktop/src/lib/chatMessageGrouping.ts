import type { ChatMessageRecord } from "@/lib/chatEvents";

// A tool_use and its tool_result arrive as two separate stream-json events
// (the result can lag behind by an arbitrary number of other events while the
// tool runs) — this folds a matched pair into one renderable ToolCallCard
// item instead of two separate list rows, the way Claude Code's own TUI
// renders a tool call as a single block. An unmatched tool_use (still
// running, no result yet) renders with `result: undefined`.
export type ChatThreadItem =
  | { type: "bubble"; record: ChatMessageRecord }
  | { type: "tool"; toolUse: ChatMessageRecord; result?: ChatMessageRecord }
  | { type: "system"; record: ChatMessageRecord }
  | { type: "notice"; record: ChatMessageRecord }
  | { type: "unknown"; record: ChatMessageRecord };

export function groupChatMessages(records: ChatMessageRecord[]): ChatThreadItem[] {
  const resultsByToolUseId = new Map<string, ChatMessageRecord>();
  const toolUseIds = new Set<string>();
  for (const r of records) {
    if (r.kind === "tool_result" && r.toolUseId) resultsByToolUseId.set(r.toolUseId, r);
    if (r.kind === "tool_use" && r.toolUseId) toolUseIds.add(r.toolUseId);
  }

  const items: ChatThreadItem[] = [];
  for (const r of records) {
    switch (r.kind) {
      case "tool_result":
        // Normally folded into its tool_use card below. With no tool_use to
        // fold into (evicted by the store's cap, or a transcript window
        // starting mid-tool-call) it would vanish — surface it instead.
        if (!r.toolUseId || !toolUseIds.has(r.toolUseId)) items.push({ type: "unknown", record: r });
        break;
      case "tool_use":
        items.push({ type: "tool", toolUse: r, result: r.toolUseId ? resultsByToolUseId.get(r.toolUseId) : undefined });
        break;
      case "text":
      case "thinking":
        items.push({ type: "bubble", record: r });
        break;
      case "system":
      case "result":
        items.push({ type: "system", record: r });
        break;
      case "notice":
        items.push({ type: "notice", record: r });
        break;
      default:
        items.push({ type: "unknown", record: r });
    }
  }
  return items;
}
