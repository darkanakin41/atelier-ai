import { describe, it, expect, beforeEach } from "vitest";
import { correlateStatusEvent, applyStatusEvent, clearPendingState, __resetPendingStateCache } from "@/lib/statusEventCorrelation";
import type { PendingState } from "@/lib/statusEventCorrelation";

const EMPTY: PendingState = { pendingTool: undefined, pendingSubagents: 0, doneDeferred: false };

describe("correlateStatusEvent", () => {
  it("caches a tool event and emits no session event", () => {
    const result = correlateStatusEvent("tool", { toolName: "Edit", toolTarget: "foo.rs" }, EMPTY);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState.pendingTool).toEqual({ toolName: "Edit", toolTarget: "foo.rs" });
  });

  it("attaches a cached tool's detail to the next blocked event, then clears it", () => {
    const pending = { ...EMPTY, pendingTool: { toolName: "Edit", toolTarget: "foo.rs" } };
    const result = correlateStatusEvent("blocked", {}, pending);
    expect(result.sessionEvent).toEqual({ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" });
    expect(result.nextState.pendingTool).toBeUndefined();
  });

  it("emits a plain blocked event when no tool detail is pending", () => {
    const result = correlateStatusEvent("blocked", {}, EMPTY);
    expect(result.sessionEvent).toBe("blocked");
    expect(result.nextState.pendingTool).toBeUndefined();
  });

  it("clears pending tool detail on done (no subagent pending), passing the event through", () => {
    const pending = { ...EMPTY, pendingTool: { toolName: "Edit", toolTarget: "foo.rs" } };
    expect(correlateStatusEvent("done", {}, pending)).toEqual({
      sessionEvent: "done",
      nextState: { ...EMPTY },
    });
  });

  it("leaves unrelated pending tool detail untouched for other event types", () => {
    const pending = { ...EMPTY, pendingTool: { toolName: "Edit", toolTarget: "foo.rs" } };
    const result = correlateStatusEvent("focused", {}, pending);
    expect(result.sessionEvent).toBe("focused");
    expect(result.nextState.pendingTool).toBe(pending.pendingTool);
  });

  it("drops unknown event kinds instead of forwarding them as a SessionEvent", () => {
    // A blind `event as SessionEvent` cast would leak these through and hit a
    // consumer's fallback branch (e.g. SessionPane's `else` clearing the
    // pending permission-prompt tool) on an event it was never meant to see.
    const pending = { ...EMPTY, pendingTool: { toolName: "Edit", toolTarget: "foo.rs" } };
    const result = correlateStatusEvent("some-future-event", {}, pending);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState.pendingTool).toBe(pending.pendingTool);
  });

  it("increments the pending-subagent count on subagent_start and emits no session event", () => {
    const result = correlateStatusEvent("subagent_start", {}, EMPTY);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState.pendingSubagents).toBe(1);
  });

  it("decrements the pending-subagent count on subagent_done, floored at zero", () => {
    const oneRunning = { ...EMPTY, pendingSubagents: 1 };
    expect(correlateStatusEvent("subagent_done", {}, oneRunning).nextState.pendingSubagents).toBe(0);
    expect(correlateStatusEvent("subagent_done", {}, EMPTY).nextState.pendingSubagents).toBe(0);
  });

  it("defers a done transition while a subagent is still pending, instead of committing it", () => {
    const oneRunning = { ...EMPTY, pendingSubagents: 1 };
    const result = correlateStatusEvent("done", {}, oneRunning);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState).toEqual({ pendingTool: undefined, pendingSubagents: 1, doneDeferred: true });
  });

  it("replays the deferred done once the last pending subagent finishes", () => {
    const deferred = { pendingTool: undefined, pendingSubagents: 1, doneDeferred: true };
    const result = correlateStatusEvent("subagent_done", {}, deferred);
    expect(result.sessionEvent).toBe("done");
    expect(result.nextState).toEqual({ pendingTool: undefined, pendingSubagents: 0, doneDeferred: false });
  });

  it("does not replay a deferred done while other subagents are still pending", () => {
    const deferred = { pendingTool: undefined, pendingSubagents: 2, doneDeferred: true };
    const result = correlateStatusEvent("subagent_done", {}, deferred);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState).toEqual({ pendingTool: undefined, pendingSubagents: 1, doneDeferred: true });
  });

  it("resets the full pending state on a new turn (started), not just doneDeferred", () => {
    // A subagent whose "subagent_start" arrived but whose "subagent_done"
    // never will (permission denied, the turn interrupted, the subagent
    // crashing) must not wedge pendingSubagents above zero forever — that
    // would defer every later "done" for the rest of the session's life.
    // A new turn is the only point at which the stale count can be known
    // to be wrong, since the events carry no subagent id to reconcile.
    const wedged = { pendingTool: { toolName: "Edit", toolTarget: "foo.rs" }, pendingSubagents: 1, doneDeferred: true };
    const result = correlateStatusEvent("started", {}, wedged);
    expect(result.sessionEvent).toBe("started");
    expect(result.nextState).toEqual(EMPTY);
  });

  it("resets the full pending state on submitted too, the classifyScreen-path turn boundary", () => {
    const wedged = { pendingTool: { toolName: "Edit", toolTarget: "foo.rs" }, pendingSubagents: 1, doneDeferred: true };
    const result = correlateStatusEvent("submitted", {}, wedged);
    expect(result.sessionEvent).toBe("submitted");
    expect(result.nextState).toEqual(EMPTY);
  });
});

describe("applyStatusEvent / clearPendingState (shared cache)", () => {
  beforeEach(() => __resetPendingStateCache());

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
    // ptyId — they must observe the same pending state, not diverge.
    applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    const fromGlobalListener = applyStatusEvent("a:0", "blocked", {});
    expect(fromGlobalListener).toEqual({ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" });
  });

  it("clearPendingState drops a ptyId's cached state so a later blocked event is plain", () => {
    applyStatusEvent("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    clearPendingState("a:0");
    expect(applyStatusEvent("a:0", "blocked", {})).toBe("blocked");
  });

  it("blocks a done transition end-to-end while a dispatched subagent is still running, then replays it once it finishes", () => {
    expect(applyStatusEvent("a:0", "subagent_start", {})).toBeUndefined();
    expect(applyStatusEvent("a:0", "done", {})).toBeUndefined();
    expect(applyStatusEvent("a:0", "subagent_done", {})).toBe("done");
  });

  it("keeps a session at rest when subagent_done arrives with nothing pending (unmatched remote-host done)", () => {
    expect(applyStatusEvent("a:0", "subagent_done", {})).toBeUndefined();
  });

  it("does not wedge future turns when a dispatched subagent's start is never matched by a done (denied/interrupted/crashed)", () => {
    // Regression test: subagent_start with no subagent_done (e.g. the Task
    // permission prompt was denied) used to leave pendingSubagents stuck at
    // 1 forever, deferring every later "done" for the rest of the pane's
    // life. A new turn ("started") must fully reset the pending state.
    expect(applyStatusEvent("a:0", "subagent_start", {})).toBeUndefined();
    expect(applyStatusEvent("a:0", "done", {})).toBeUndefined(); // deferred, never replayed

    expect(applyStatusEvent("a:0", "started", {})).toBe("started");
    expect(applyStatusEvent("a:0", "done", {})).toBe("done"); // not stuck deferred anymore
  });
});
