import { describe, it, expect, beforeEach } from "vitest";
import { correlateStatusEvent, applyStatusEvent, clearPendingTool, __resetPendingToolCache } from "@/lib/statusEventCorrelation";

describe("correlateStatusEvent", () => {
  it("caches a tool event and emits no session event", () => {
    const result = correlateStatusEvent("tool", { toolName: "Edit", toolTarget: "foo.rs" }, undefined);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextPendingTool).toEqual({ toolName: "Edit", toolTarget: "foo.rs" });
  });

  it("attaches a cached tool's detail to the next blocked event, then clears it", () => {
    const result = correlateStatusEvent("blocked", {}, { toolName: "Edit", toolTarget: "foo.rs" });
    expect(result.sessionEvent).toEqual({ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" });
    expect(result.nextPendingTool).toBeUndefined();
  });

  it("emits a plain blocked event when no tool detail is pending", () => {
    const result = correlateStatusEvent("blocked", {}, undefined);
    expect(result.sessionEvent).toBe("blocked");
    expect(result.nextPendingTool).toBeUndefined();
  });

  it("clears pending tool detail on started/done, passing the event through", () => {
    const pending = { toolName: "Edit", toolTarget: "foo.rs" };
    expect(correlateStatusEvent("started", {}, pending)).toEqual({
      sessionEvent: "started",
      nextPendingTool: undefined,
    });
    expect(correlateStatusEvent("done", {}, pending)).toEqual({
      sessionEvent: "done",
      nextPendingTool: undefined,
    });
  });

  it("leaves unrelated pending tool detail untouched for other event types", () => {
    const pending = { toolName: "Edit", toolTarget: "foo.rs" };
    const result = correlateStatusEvent("submitted", {}, pending);
    expect(result.sessionEvent).toBe("submitted");
    expect(result.nextPendingTool).toBe(pending);
  });

  it("drops unknown event kinds (e.g. subagent_start/subagent_done) instead of forwarding them as a SessionEvent", () => {
    // A blind `event as SessionEvent` cast would leak these through and hit a
    // consumer's fallback branch (e.g. SessionPane's `else` clearing the
    // pending permission-prompt tool) on an event it was never meant to see.
    const pending = { toolName: "Edit", toolTarget: "foo.rs" };
    expect(correlateStatusEvent("subagent_start", {}, pending)).toEqual({
      sessionEvent: undefined,
      nextPendingTool: pending,
    });
    expect(correlateStatusEvent("subagent_done", {}, pending)).toEqual({
      sessionEvent: undefined,
      nextPendingTool: pending,
    });
  });
});

describe("applyStatusEvent / clearPendingTool (shared cache)", () => {
  beforeEach(() => __resetPendingToolCache());

  it("caches a tool event per ptyId and attaches it to that ptyId's next blocked event", () => {
    expect(applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" })).toBeUndefined();
    expect(applyStatusEvent("a:0", "blocked", {})).toEqual({
      type: "blocked",
      toolName: "Edit",
      toolTarget: "foo.rs",
    });
  });

  it("keeps two ptyIds' pending tool state independent", () => {
    applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "a.rs" });
    applyStatusEvent("b:0", "tool", { toolName: "Read", toolTarget: "b.rs" });
    expect(applyStatusEvent("a:0", "blocked", {})).toEqual({ type: "blocked", toolName: "Edit", toolTarget: "a.rs" });
    expect(applyStatusEvent("b:0", "blocked", {})).toEqual({ type: "blocked", toolName: "Read", toolTarget: "b.rs" });
  });

  it("is the single source of truth for two independent callers correlating the same ptyId", () => {
    // Mirrors usePtySession's per-pane subscription and globalStatusListener's
    // app-lifetime subscription both calling applyStatusEvent for the same
    // ptyId — they must observe the same pending-tool state, not diverge.
    applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    const fromGlobalListener = applyStatusEvent("a:0", "blocked", {});
    expect(fromGlobalListener).toEqual({ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" });
  });

  it("clearPendingTool drops a ptyId's cached tool detail so a later blocked event is plain", () => {
    applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    clearPendingTool("a:0");
    expect(applyStatusEvent("a:0", "blocked", {})).toBe("blocked");
  });
});
