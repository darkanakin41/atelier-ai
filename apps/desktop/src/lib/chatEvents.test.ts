import { describe, expect, it } from "vitest";
import { parseChatEvent, extractModelIdentity } from "./chatEvents";

describe("parseChatEvent", () => {
  it("parses an assistant text block", () => {
    const [record] = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "text", text: "hello there" }] },
    });
    expect(record).toMatchObject({ role: "assistant", kind: "text", text: "hello there" });
  });

  it("parses an assistant tool_use block", () => {
    const [record] = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "toolu_1", name: "Edit", input: { file: "a.rs" } }] },
    });
    expect(record).toMatchObject({
      role: "assistant",
      kind: "tool_use",
      toolName: "Edit",
      toolUseId: "toolu_1",
      toolInput: { file: "a.rs" },
    });
  });

  it("parses a user tool_result block, including an error result", () => {
    const [record] = parseChatEvent("s1", {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok", is_error: false }] },
    });
    expect(record).toMatchObject({ role: "user", kind: "tool_result", text: "ok", isError: false });

    const [errRecord] = parseChatEvent("s1", {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "boom", is_error: true }] },
    });
    expect(errRecord).toMatchObject({ kind: "tool_result", text: "boom", isError: true });
  });

  it("parses a tool_result whose content is a block array (Claude's other documented tool_result shape), not just a plain string", () => {
    const [record] = parseChatEvent("s1", {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: [{ type: "text", text: "line one" }, { type: "text", text: "line two" }],
          },
        ],
      },
    });
    expect(record).toMatchObject({ kind: "tool_result", text: "line one\nline two" });
  });

  it("parses an assistant thinking block, ignoring its opaque signature", () => {
    const [record] = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "thinking", thinking: "let me consider this", signature: "abc123" }] },
    });
    expect(record).toMatchObject({ role: "assistant", kind: "thinking", text: "let me consider this" });
  });

  it("still recognizes a thinking block with empty reasoning text as 'thinking', not 'unknown' (real shape seen live: 2026-09-08)", () => {
    const [record] = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "thinking", thinking: "", signature: "abc123" }] },
    });
    expect(record).toMatchObject({ role: "assistant", kind: "thinking", text: "" });
  });

  it("gives a tool_use record and its later tool_result a different record id, even though they share the same toolUseId (regression: the store dedupes by id, so a collision here silently overwrote the tool_use entry and made the whole card vanish once its result arrived — verified live 2026-09-08)", () => {
    const [toolUse] = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "package.json" } }] },
    });
    const [toolResult] = parseChatEvent("s1", {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "0.0.0" }] },
    });
    expect(toolUse.toolUseId).toBe("toolu_1");
    expect(toolResult.toolUseId).toBe("toolu_1");
    expect(toolUse.id).not.toBe(toolResult.id);
  });

  it("splits multiple content blocks in one turn into separate records", () => {
    const records = parseChatEvent("s1", {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "Let me check that." },
          { type: "tool_use", id: "toolu_2", name: "Bash", input: { command: "ls" } },
        ],
      },
    });
    expect(records).toHaveLength(2);
    expect(records[0].kind).toBe("text");
    expect(records[1].kind).toBe("tool_use");
  });

  it("tags a result event as a system/result record", () => {
    const [record] = parseChatEvent("s1", { type: "result", subtype: "success" });
    expect(record).toMatchObject({ role: "system", kind: "result" });
  });

  it("tags a system event as a system record", () => {
    const [record] = parseChatEvent("s1", { type: "system", subtype: "init" });
    expect(record).toMatchObject({ role: "system", kind: "system" });
  });

  it("tags a rate_limit_event as a system record — quota telemetry, not conversation content, not an unrecognized shape", () => {
    const [record] = parseChatEvent("s1", {
      type: "rate_limit_event",
      session_id: "sess-1",
      rate_limit_info: { status: "allowed" },
    });
    expect(record).toMatchObject({ role: "system", kind: "system" });
  });

  it.each([
    "queue-operation",
    "attachment",
    "atis-latch",
    "last-prompt",
    "mode",
    "permission-mode",
    "cost-state",
    "file-history-snapshot",
    "artifact-autoreact-ledger",
    "artifact-comment-monitor",
    "ai-title",
    "relocated",
    "worktree-state",
    "pr-link",
    "frame-link",
  ])(
    "hides a %s event as a system record instead of showing it as unrecognized (regression: a newer CLI build's session-bookkeeping events flooded the thread as visible 'unrecognized event' rows, verified live 2026-09-09/10)",
    (type) => {
      const [record] = parseChatEvent("s1", { type, sessionId: "s1" });
      expect(record).toMatchObject({ role: "system", kind: "system" });
    },
  );

  it("falls back to an unknown record for an unrecognized type, without dropping the data", () => {
    const [record] = parseChatEvent("s1", { type: "something_future_versions_might_add", foo: "bar" });
    expect(record.kind).toBe("unknown");
    expect(record.raw).toMatchObject({ type: "something_future_versions_might_add", foo: "bar" });
  });

  it("falls back to an unknown record for a non-object event instead of throwing", () => {
    const [record] = parseChatEvent("s1", "not an object");
    expect(record.kind).toBe("unknown");
    expect(record.raw).toBe("not an object");
  });

  it("falls back to an unknown record when an assistant message has no content array", () => {
    const [record] = parseChatEvent("s1", { type: "assistant", message: {} });
    expect(record.kind).toBe("unknown");
  });

  it("falls back to a single top-level unknown record when a content array is present but every block is unrecognized (distinct from the no-content-array case above)", () => {
    const records = parseChatEvent("s1", {
      type: "assistant",
      message: { content: [{ type: "some_future_block_type" }, { type: "another_future_block_type" }] },
    });
    expect(records).toHaveLength(1);
    expect(records[0].kind).toBe("unknown");
    expect(records[0].raw).toMatchObject({ type: "assistant" });
  });

  it("produces stable, distinct ids for two blocks in the same event", () => {
    const records = parseChatEvent(
      "s1",
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "a" },
            { type: "text", text: "b" },
          ],
        },
      },
      1000,
    );
    expect(records[0].id).not.toBe(records[1].id);
  });

  it("gives blocks with no id of their own distinct record ids across two events sharing a timestamp and block index (regression: parallel tool_results parsed in the same millisecond collided, and the id-deduped store dropped one)", () => {
    const [first] = parseChatEvent(
      "s1",
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "a" }] } },
      1000,
    );
    const [second] = parseChatEvent(
      "s1",
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "b" }] } },
      1000,
    );
    expect(first.id).not.toBe(second.id);
  });

  it("gives two result events parsed at the same timestamp distinct record ids", () => {
    const [first] = parseChatEvent("s1", { type: "result", subtype: "success" }, 1000);
    const [second] = parseChatEvent("s1", { type: "result", subtype: "success" }, 1000);
    expect(first.id).not.toBe(second.id);
  });
});

describe("extractModelIdentity", () => {
  it("extracts the modelId from a 'model' attachment event", () => {
    const modelId = extractModelIdentity({
      type: "attachment",
      attachment: {
        type: "model",
        identity: { modelId: "claude-sonnet-5", marketingName: "Sonnet 5", knowledgeCutoff: "January 2026" },
        text: "You are powered by the model named Sonnet 5.",
      },
    });
    expect(modelId).toBe("claude-sonnet-5");
  });

  it("returns null for a non-model attachment event", () => {
    const modelId = extractModelIdentity({
      type: "attachment",
      attachment: { type: "environment", cwd: "/repo" },
    });
    expect(modelId).toBeNull();
  });

  it("returns null for a non-attachment event", () => {
    expect(extractModelIdentity({ type: "assistant", message: { content: [] } })).toBeNull();
  });

  it("returns null for a non-object event instead of throwing", () => {
    expect(extractModelIdentity("not an object")).toBeNull();
    expect(extractModelIdentity(null)).toBeNull();
  });

  it("returns null when identity.modelId is missing or not a string", () => {
    expect(extractModelIdentity({ type: "attachment", attachment: { type: "model", identity: {} } })).toBeNull();
    expect(
      extractModelIdentity({ type: "attachment", attachment: { type: "model", identity: { modelId: 42 } } }),
    ).toBeNull();
  });
});
