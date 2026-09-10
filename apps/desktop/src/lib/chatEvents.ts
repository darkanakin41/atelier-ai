// Turns one `claude -p --output-format stream-json` event (already parsed as
// JSON by chat.rs's reader thread — nothing here re-parses text) into zero or
// more renderable chat records. An assistant/user turn can carry several
// content blocks (text + a tool_use, say), so this returns an array rather
// than a single record.
//
// The exact stream-json shape is Claude Code's own CLI output format, not
// something this app controls — kept defensive: an unrecognized `type` or a
// content block this doesn't know yet becomes a visible "unknown" record
// (carrying the raw JSON) instead of being silently dropped, so a future CLI
// version's new event shape degrades to "something happened, here's the
// data" rather than losing history outright.

export type ChatMessageRecord = {
  id: string;
  role: "user" | "assistant" | "system" | "unknown";
  // "notice" is a locally-synthesized (not parsed from the CLI's own
  // stream-json) client-side status line — a turn stopped by the user, or one
  // that exited non-zero — rendered as plain text, not the "unknown"
  // fallback's raw-JSON dump (that dump is for a genuinely unrecognized event
  // shape; a notice's `text` is already the whole story).
  kind: "text" | "thinking" | "tool_use" | "tool_result" | "system" | "result" | "notice" | "unknown";
  text?: string;
  toolName?: string;
  toolInput?: unknown;
  toolUseId?: string;
  isError?: boolean;
  raw: unknown;
  createdAt: number;
};

type ContentBlock = {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  // Extended-thinking block. `signature` is an opaque verification hash
  // (not meaningful to render) — only `thinking` (the reasoning text) is
  // read here.
  thinking?: string;
};

// Monotonic across every fallback id this module hands out. Timestamp+index
// alone is NOT unique: `createdAt` defaults to Date.now() (1ms resolution) and
// `index` is only a block's position inside its own event, so two events
// parsed in the same millisecond — two parallel tool_result turns, each a
// single block at index 0, is the everyday shape — would mint the same id and
// the chat-messages store (deduped by id, see store/chatMessages.ts) would
// drop one. Same failure as the tool_use/tool_result collision documented in
// fromBlock, one layer out. Ids only need to be unique within one app
// instance's local store, so a plain in-memory counter is enough.
let recordSeq = 0;

// Event `type`s with no user-facing conversation content — hidden from the
// thread (kind: "system") rather than shown via the visible "unknown"
// fallback. See parseChatEvent's own comment for what each one is.
const HIDDEN_BOOKKEEPING_TYPES = new Set([
  "system",
  "rate_limit_event",
  "queue-operation",
  "attachment",
  "atis-latch",
  "last-prompt",
  "mode",
  "permission-mode",
  "cost-state",
  // File-backup/undo-snapshot bookkeeping (verified live 2026-09-09) — tracks
  // edited-file backups for the CLI's own undo, not conversation content.
  "file-history-snapshot",
  // Artifact tracking (verified live 2026-09-09) — the CLI's own bookkeeping
  // for artifacts it created/rendered (autoreact ledger, comment-monitor
  // arming state), not conversation content.
  "artifact-autoreact-ledger",
  "artifact-comment-monitor",
  // Session/worktree/PR lifecycle metadata (verified live 2026-09-10) — the
  // CLI's own bookkeeping for the session's auto-generated title, a cwd
  // relocation (e.g. entering a git worktree), the worktree session's own
  // state, a PR/MR opened from within the session, and a linked
  // artifact/frame (carries an artifact count) — none of it conversation
  // content.
  "ai-title",
  "relocated",
  "worktree-state",
  "pr-link",
  "frame-link",
]);

function fallbackId(sessionId: string, createdAt: number, suffix: string | number): string {
  return `${sessionId}:${createdAt}:${suffix}:${recordSeq++}`;
}

function blockText(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (typeof c === "object" && c && "text" in c ? String((c as { text: unknown }).text) : ""))
      .filter(Boolean)
      .join("\n");
  }
  return undefined;
}

function fromBlock(
  sessionId: string,
  role: ChatMessageRecord["role"],
  block: ContentBlock,
  createdAt: number,
  index: number,
): ChatMessageRecord | null {
  // A tool_result block has no `id` of its own — only `tool_use_id`,
  // referencing the call it answers. That reference is deliberately kept
  // OUT of idBase (used only for the `toolUseId` field, which
  // chatMessageGrouping.ts pairs on): a tool_use record and its tool_result
  // record must never share a record `id`, or the chat-messages store
  // (deduped by id, see store/chatMessages.ts) silently overwrites the
  // tool_use entry in place the moment its result arrives — the tool call's
  // whole card vanishing from the thread instead of resolving. Verified live
  // (2026-09-08): this is exactly what happened before this fix.
  const idBase = block.id ?? fallbackId(sessionId, createdAt, index);
  switch (block.type) {
    case "text":
      if (!block.text) return null;
      return { id: idBase, role, kind: "text", text: block.text, raw: block, createdAt };
    case "thinking":
      // Unlike "text" above, a record is returned even when the reasoning
      // text is empty — a recognized block that happens to carry nothing
      // this turn is still recognized (kind: "thinking"), not "unknown".
      // The renderer decides whether an empty one is worth a row.
      return { id: idBase, role, kind: "thinking", text: block.thinking, raw: block, createdAt };
    case "tool_use":
      return {
        id: idBase,
        role,
        kind: "tool_use",
        toolName: block.name,
        toolInput: block.input,
        toolUseId: block.id,
        raw: block,
        createdAt,
      };
    case "tool_result":
      return {
        id: idBase,
        role,
        kind: "tool_result",
        text: blockText(block.content),
        toolUseId: block.tool_use_id,
        isError: block.is_error,
        raw: block,
        createdAt,
      };
    default:
      return null;
  }
}

/** Parses one stream-json event into the records it should render as. */
export function parseChatEvent(sessionId: string, event: unknown, createdAt: number = Date.now()): ChatMessageRecord[] {
  if (typeof event !== "object" || event === null) {
    return [{ id: fallbackId(sessionId, createdAt, "unknown"), role: "unknown", kind: "unknown", raw: event, createdAt }];
  }
  const obj = event as Record<string, unknown>;
  const type = obj.type;

  if (type === "assistant" || type === "user") {
    const role: ChatMessageRecord["role"] = type;
    const message = obj.message as { content?: unknown } | undefined;
    const content = message?.content;
    if (!Array.isArray(content)) {
      // A plain string `content` (no content-block array) is still a real,
      // renderable text turn; anything else with no usable content (missing
      // entirely, or some other shape this doesn't recognize) is unknown
      // rather than a text bubble with nothing in it.
      const text = typeof content === "string" ? content : undefined;
      return text
        ? [{ id: fallbackId(sessionId, createdAt, 0), role, kind: "text", text, raw: obj, createdAt }]
        : [{ id: fallbackId(sessionId, createdAt, 0), role, kind: "unknown", raw: obj, createdAt }];
    }
    const records = content
      .map((block, i) => fromBlock(sessionId, role, block as ContentBlock, createdAt, i))
      .filter((r): r is ChatMessageRecord => r !== null);
    return records.length
      ? records
      : [{ id: fallbackId(sessionId, createdAt, 0), role, kind: "unknown", raw: obj, createdAt }];
  }

  if (type === "result") {
    return [{ id: fallbackId(sessionId, createdAt, "result"), role: "system", kind: "result", raw: obj, createdAt }];
  }

  // Verified against a real `claude -p --output-format stream-json --verbose`
  // run (2026-09-08): "system" (init) and "rate_limit_event" (quota/usage
  // telemetry) both arrive as real, known event types with no user-facing
  // content — same "system" bucket (hidden from the thread, still logged and
  // persisted) as "result" above. Not the same as a genuinely unrecognized
  // type, which stays visible via the "unknown" fallback below.
  //
  // A newer CLI build (v2.1.266, verified live 2026-09-09) adds a whole
  // family of session-bookkeeping event types with no conversation content —
  // queue state, the SDK's own env/model/tool-listing/skill-listing/plan-mode
  // "attachment" snapshots (echoing what the terminal path already gets as
  // system-reminder text baked into the prompt, not new user-facing data),
  // interactive-mode/permission-mode markers, and cost accounting. Genuinely
  // unrecognized in the sense that this app doesn't parse their payload, but
  // NOT unknown in the "might be real conversation content" sense the
  // visible "unknown" fallback exists for — flooded the thread with dozens of
  // "unrecognized event" rows per turn before this fix. Same hidden bucket
  // (HIDDEN_BOOKKEEPING_TYPES, defined near fallbackId above).
  if (typeof type === "string" && HIDDEN_BOOKKEEPING_TYPES.has(type)) {
    return [{ id: fallbackId(sessionId, createdAt, "system"), role: "system", kind: "system", raw: obj, createdAt }];
  }

  return [{ id: fallbackId(sessionId, createdAt, "unknown"), role: "unknown", kind: "unknown", raw: obj, createdAt }];
}

/**
 * Pulls the real `--model`-flag-compatible id (e.g. "claude-sonnet-5") out of
 * the CLI's own `attachment`/type "model" bookkeeping event (hidden from the
 * thread by parseChatEvent above, same event) — the only place this app can
 * learn which model is actually answering when no explicit `--model` flag
 * was passed and the CLI fell back to its own default. `identity.modelId` is
 * used rather than the more human-readable `identity.marketingName` (e.g.
 * "Sonnet 5") because a caller may round-trip this value back into a model
 * override (see ChatStatusStrip's "custom" model item) — marketingName isn't
 * a value the CLI's `--model` flag would accept.
 */
export function extractModelIdentity(event: unknown): string | null {
  if (typeof event !== "object" || event === null) return null;
  const obj = event as Record<string, unknown>;
  if (obj.type !== "attachment") return null;
  const attachment = obj.attachment as Record<string, unknown> | undefined;
  if (attachment?.type !== "model") return null;
  const identity = attachment.identity as Record<string, unknown> | undefined;
  const modelId = identity?.modelId;
  return typeof modelId === "string" && modelId ? modelId : null;
}
