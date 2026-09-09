import { describe, expect, it } from "vitest";
import { groupChatMessages } from "./chatMessageGrouping";
import type { ChatMessageRecord } from "./chatEvents";

const text = (id: string, role: ChatMessageRecord["role"] = "assistant"): ChatMessageRecord => ({
  id,
  role,
  kind: "text",
  text: id,
  raw: {},
  createdAt: 0,
});

const toolUse = (id: string): ChatMessageRecord => ({
  id,
  role: "assistant",
  kind: "tool_use",
  toolUseId: id,
  toolName: "Bash",
  raw: {},
  createdAt: 0,
});

const toolResult = (toolUseId: string): ChatMessageRecord => ({
  id: `result-${toolUseId}`,
  role: "user",
  kind: "tool_result",
  toolUseId,
  text: "ok",
  raw: {},
  createdAt: 0,
});

describe("groupChatMessages", () => {
  it("renders a text record as a bubble item", () => {
    const items = groupChatMessages([text("m1")]);
    expect(items).toEqual([{ type: "bubble", record: text("m1") }]);
  });

  it("renders a thinking record as a bubble item too (ChatMessageBubble itself styles it differently)", () => {
    const thinking: ChatMessageRecord = { id: "th1", role: "assistant", kind: "thinking", text: "hmm", raw: {}, createdAt: 0 };
    const items = groupChatMessages([thinking]);
    expect(items).toEqual([{ type: "bubble", record: thinking }]);
  });

  it("folds a matched tool_use + tool_result pair into one tool item, not two rows", () => {
    const items = groupChatMessages([toolUse("t1"), toolResult("t1")]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "tool", toolUse: { id: "t1" }, result: { toolUseId: "t1" } });
  });

  it("keeps an unmatched (still-running) tool_use, with no result", () => {
    const items = groupChatMessages([toolUse("t1")]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "tool", toolUse: { id: "t1" }, result: undefined });
  });

  it("pairs the correct result when multiple tool calls are in flight", () => {
    const items = groupChatMessages([toolUse("t1"), toolUse("t2"), toolResult("t2"), toolResult("t1")]);
    expect(items).toHaveLength(2);
    const byId = Object.fromEntries(items.map((i) => [i.type === "tool" ? i.toolUse.id : "", i]));
    expect(byId["t1"]).toMatchObject({ result: { toolUseId: "t1" } });
    expect(byId["t2"]).toMatchObject({ result: { toolUseId: "t2" } });
  });

  it("preserves message order: text, tool call, text", () => {
    const items = groupChatMessages([text("a"), toolUse("t1"), toolResult("t1"), text("b")]);
    expect(items.map((i) => i.type)).toEqual(["bubble", "tool", "bubble"]);
  });

  it("tags a system/result record as a system item", () => {
    const record: ChatMessageRecord = { id: "r1", role: "system", kind: "result", raw: {}, createdAt: 0 };
    const items = groupChatMessages([record]);
    expect(items).toEqual([{ type: "system", record }]);
  });

  it("surfaces an orphaned tool_result (no matching tool_use) rather than dropping it", () => {
    const orphan = toolResult("missing");
    const items = groupChatMessages([text("a"), orphan]);
    expect(items).toEqual([{ type: "bubble", record: text("a") }, { type: "unknown", record: orphan }]);
  });

  it("surfaces a tool_result with no toolUseId at all", () => {
    const record: ChatMessageRecord = { id: "r0", role: "user", kind: "tool_result", text: "ok", raw: {}, createdAt: 0 };
    expect(groupChatMessages([record])).toEqual([{ type: "unknown", record }]);
  });

  it("tags an unrecognized record as an unknown item rather than dropping it", () => {
    const record: ChatMessageRecord = { id: "u1", role: "unknown", kind: "unknown", raw: { weird: true }, createdAt: 0 };
    const items = groupChatMessages([record]);
    expect(items).toEqual([{ type: "unknown", record }]);
  });

  it("tags a notice record (a client-synthesized status line, not a parsed CLI event) as a notice item", () => {
    const record: ChatMessageRecord = { id: "n1", role: "system", kind: "notice", text: "Stopped by user.", raw: {}, createdAt: 0 };
    const items = groupChatMessages([record]);
    expect(items).toEqual([{ type: "notice", record }]);
  });
});
