import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  correlateStatusEvent,
  applyStatusEvent,
  clearPendingState,
  subscribePaneStatusEvents,
  __resetPendingStateCache,
} from "@/lib/statusEventCorrelation";
import type { PendingState } from "@/lib/statusEventCorrelation";
import { DONE_DEBOUNCE_MS } from "@/lib/statusDoneDebounce";

const EMPTY: PendingState = {
  pendingTool: undefined,
  pendingSubagents: 0,
  pendingWorkflows: 0,
  pendingMonitor: false,
  pendingWatchUrls: new Set(),
  pendingScheduled: false,
  doneDeferred: false,
};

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
    expect(result.nextState).toEqual({ ...EMPTY, pendingSubagents: 1, doneDeferred: true });
  });

  it("replays the deferred done once the last pending subagent finishes", () => {
    const deferred = { ...EMPTY, pendingSubagents: 1, doneDeferred: true };
    const result = correlateStatusEvent("subagent_done", {}, deferred);
    expect(result.sessionEvent).toBe("done");
    expect(result.nextState).toEqual({ ...EMPTY, pendingSubagents: 0, doneDeferred: false });
  });

  it("does not replay a deferred done while other subagents are still pending", () => {
    const deferred = { ...EMPTY, pendingSubagents: 2, doneDeferred: true };
    const result = correlateStatusEvent("subagent_done", {}, deferred);
    expect(result.sessionEvent).toBeUndefined();
    expect(result.nextState).toEqual({ ...EMPTY, pendingSubagents: 1, doneDeferred: true });
  });

  it("counts workflow_start/workflow_done as no session event, incrementing/decrementing pendingWorkflows", () => {
    // Counted (not a plain flag) so applyStatusEvent below can tell an
    // overlapping second Workflow run from the last one finishing — see the
    // onBackgroundActivity tests for the actual toggle behavior this enables.
    const pending = { ...EMPTY, pendingTool: { toolName: "Edit", toolTarget: "foo.rs" } };
    const start = correlateStatusEvent("workflow_start", {}, pending);
    expect(start.sessionEvent).toBeUndefined();
    expect(start.nextState).toEqual({ ...pending, pendingWorkflows: 1 });

    const secondStart = correlateStatusEvent("workflow_start", {}, start.nextState);
    expect(secondStart.nextState.pendingWorkflows).toBe(2);

    const done = correlateStatusEvent("workflow_done", {}, secondStart.nextState);
    expect(done.sessionEvent).toBeUndefined();
    expect(done.nextState.pendingWorkflows).toBe(1);

    expect(correlateStatusEvent("workflow_done", {}, EMPTY).nextState.pendingWorkflows).toBe(0);
  });

  it("adds/removes a URL from pendingWatchUrls on watch_start/watch_done, keyed by tool_target", () => {
    const start = correlateStatusEvent("watch_start", { toolTarget: "https://claude.ai/a" }, EMPTY);
    expect(start.sessionEvent).toBeUndefined();
    expect(start.nextState).toEqual({ ...EMPTY, pendingWatchUrls: new Set(["https://claude.ai/a"]) });

    const secondStart = correlateStatusEvent("watch_start", { toolTarget: "https://claude.ai/b" }, start.nextState);
    expect(secondStart.nextState.pendingWatchUrls).toEqual(new Set(["https://claude.ai/a", "https://claude.ai/b"]));

    const done = correlateStatusEvent("watch_done", { toolTarget: "https://claude.ai/a" }, secondStart.nextState);
    expect(done.sessionEvent).toBeUndefined();
    expect(done.nextState.pendingWatchUrls).toEqual(new Set(["https://claude.ai/b"]));
  });

  it("does not add a duplicate entry when the same URL is watched twice (regression: unkeyed count double-counting)", () => {
    const first = correlateStatusEvent("watch_start", { toolTarget: "https://claude.ai/a" }, EMPTY);
    const second = correlateStatusEvent("watch_start", { toolTarget: "https://claude.ai/a" }, first.nextState);
    expect(second.nextState.pendingWatchUrls).toEqual(new Set(["https://claude.ai/a"]));
  });

  it("does not remove an unrelated URL when unwatching one that was never watched (regression: mismatched unwatch desync)", () => {
    const watchingA = { ...EMPTY, pendingWatchUrls: new Set(["https://claude.ai/a"]) };
    const result = correlateStatusEvent("watch_done", { toolTarget: "https://claude.ai/b" }, watchingA);
    expect(result.nextState.pendingWatchUrls).toEqual(new Set(["https://claude.ai/a"]));
  });

  it("is a no-op for watch_start/watch_done with no target to key on", () => {
    expect(correlateStatusEvent("watch_start", {}, EMPTY).nextState).toEqual(EMPTY);
    expect(correlateStatusEvent("watch_done", {}, EMPTY).nextState).toEqual(EMPTY);
  });

  it("sets/clears pendingScheduled on scheduled_on/scheduled_off, with no session event", () => {
    const on = correlateStatusEvent("scheduled_on", {}, EMPTY);
    expect(on.sessionEvent).toBeUndefined();
    expect(on.nextState).toEqual({ ...EMPTY, pendingScheduled: true });

    const off = correlateStatusEvent("scheduled_off", {}, on.nextState);
    expect(off.sessionEvent).toBeUndefined();
    expect(off.nextState).toEqual(EMPTY);
  });

  it("sets pendingMonitor on monitor_start, idempotently, with no session event", () => {
    const first = correlateStatusEvent("monitor_start", {}, EMPTY);
    expect(first.sessionEvent).toBeUndefined();
    expect(first.nextState).toEqual({ ...EMPTY, pendingMonitor: true });

    // A second concurrent Monitor watch is still just "at least one active" —
    // there's no count to bump, unlike pendingWorkflows.
    const second = correlateStatusEvent("monitor_start", {}, first.nextState);
    expect(second.nextState).toEqual({ ...EMPTY, pendingMonitor: true });
  });

  it("resets the full pending state on a new turn (started), not just doneDeferred", () => {
    // A subagent whose "subagent_start" arrived but whose "subagent_done"
    // never will (permission denied, the turn interrupted, the subagent
    // crashing) must not wedge pendingSubagents above zero forever — that
    // would defer every later "done" for the rest of the session's life.
    // A new turn is the only point at which the stale count can be known
    // to be wrong, since the events carry no subagent id to reconcile.
    const wedged = {
      pendingTool: { toolName: "Edit", toolTarget: "foo.rs" },
      pendingSubagents: 1,
      pendingWorkflows: 1,
      pendingMonitor: true,
      pendingWatchUrls: new Set(["https://claude.ai/a"]),
      pendingScheduled: true,
      doneDeferred: true,
    };
    const result = correlateStatusEvent("started", {}, wedged);
    expect(result.sessionEvent).toBe("started");
    expect(result.nextState).toEqual(EMPTY);
  });

  it("resets the full pending state on exited too, so a latched workflow badge doesn't outlive the session", () => {
    const wedged = {
      pendingTool: { toolName: "Edit", toolTarget: "foo.rs" },
      pendingSubagents: 1,
      pendingWorkflows: 1,
      pendingMonitor: true,
      pendingWatchUrls: new Set(["https://claude.ai/a"]),
      pendingScheduled: true,
      doneDeferred: true,
    };
    const result = correlateStatusEvent("exited", {}, wedged);
    expect(result.sessionEvent).toBe("exited");
    expect(result.nextState).toEqual(EMPTY);
  });

  it("resets the full pending state on submitted too, the classifyScreen-path turn boundary", () => {
    const wedged = {
      pendingTool: { toolName: "Edit", toolTarget: "foo.rs" },
      pendingSubagents: 1,
      pendingWorkflows: 1,
      pendingMonitor: true,
      pendingWatchUrls: new Set(["https://claude.ai/a"]),
      pendingScheduled: true,
      doneDeferred: true,
    };
    const result = correlateStatusEvent("submitted", {}, wedged);
    expect(result.sessionEvent).toBe("submitted");
    expect(result.nextState).toEqual(EMPTY);
  });
});

describe("applyStatusEvent / clearPendingState (shared cache)", () => {
  beforeEach(() => __resetPendingStateCache());

  // applyStatusEvent delivers via an emit callback (not a return value) since
  // a "done" is debounced (see the "done debounce" describe block below) and
  // so can't always be delivered synchronously. This collects everything
  // emitted so far for tests that don't care about the debounce itself.
  function collectEmitted(ptyId: string, event: string, detail: Parameters<typeof applyStatusEvent>[2] = {}) {
    const emitted: unknown[] = [];
    applyStatusEvent(ptyId, event, detail, { emit: (e) => emitted.push(e) });
    return emitted;
  }

  it("caches a tool event per ptyId and attaches it to that ptyId's next blocked event", () => {
    expect(collectEmitted("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" })).toEqual([]);
    expect(collectEmitted("a:0", "blocked")).toEqual([{ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" }]);
  });

  it("keeps two ptyIds' pending tool state independent", () => {
    collectEmitted("a:0", "tool", { toolName: "Edit", toolTarget: "a.rs" });
    collectEmitted("b:0", "tool", { toolName: "Read", toolTarget: "b.rs" });
    expect(collectEmitted("a:0", "blocked")).toEqual([{ type: "blocked", toolName: "Edit", toolTarget: "a.rs" }]);
    expect(collectEmitted("b:0", "blocked")).toEqual([{ type: "blocked", toolName: "Read", toolTarget: "b.rs" }]);
  });

  it("is the single source of truth for two independent callers correlating the same ptyId", () => {
    // Mirrors usePtySession's per-pane subscription and globalStatusListener's
    // app-lifetime subscription both calling applyStatusEvent for the same
    // ptyId — they must observe the same pending state, not diverge.
    collectEmitted("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    const fromGlobalListener = collectEmitted("a:0", "blocked");
    expect(fromGlobalListener).toEqual([{ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" }]);
  });

  it("clearPendingState drops a ptyId's cached state so a later blocked event is plain", () => {
    collectEmitted("a:0", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
    clearPendingState("a:0");
    expect(collectEmitted("a:0", "blocked")).toEqual(["blocked"]);
  });

  it("keeps a session at rest when subagent_done arrives with nothing pending (unmatched remote-host done)", () => {
    expect(collectEmitted("a:0", "subagent_done")).toEqual([]);
  });
});

describe("applyStatusEvent — onBackgroundActivity callback", () => {
  beforeEach(() => __resetPendingStateCache());

  it("fires onBackgroundActivity('workflow', true) on workflow_start, and does not emit a SessionEvent", () => {
    const emitted: unknown[] = [];
    const backgroundActivity: unknown[] = [];
    applyStatusEvent("a:0", "workflow_start", {}, {
      emit: (e) => emitted.push(e),
      onBackgroundActivity: (source, present) => backgroundActivity.push([source, present]),
    });
    expect(emitted).toEqual([]);
    expect(backgroundActivity).toEqual([["workflow", true]]);
  });

  it("fires onBackgroundActivity('workflow', false) once the last pending workflow_done lands", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "workflow_done", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["workflow", true],
      ["workflow", false],
    ]);
  });

  it("does not clear the badge when one of two overlapping Workflow runs finishes (regression: unrefcounted toggle)", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onBackgroundActivity }); // first Workflow dispatched
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onBackgroundActivity }); // second, overlapping
    applyStatusEvent("a:0", "workflow_done", {}, { emit: () => {}, onBackgroundActivity }); // first finishes — second still running
    expect(backgroundActivity).toEqual([["workflow", true]]); // only the initial true — no premature false
    applyStatusEvent("a:0", "workflow_done", {}, { emit: () => {}, onBackgroundActivity }); // second finishes too
    expect(backgroundActivity).toEqual([
      ["workflow", true],
      ["workflow", false],
    ]);
  });

  it("does not fire onBackgroundActivity for an unmatched workflow_done (already at zero)", () => {
    const backgroundActivity: unknown[] = [];
    applyStatusEvent("a:0", "workflow_done", {}, {
      emit: () => {},
      onBackgroundActivity: (source, present) => backgroundActivity.push([source, present]),
    });
    expect(backgroundActivity).toEqual([]);
  });

  it("clears a latched workflow badge on a new turn (started) even without a matching workflow_done", () => {
    // Regression: a denied/interrupted Workflow call (or one on a remote
    // host, where workflow_done never arrives at all) must not leave the
    // badge on for the rest of the session.
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["workflow", true],
      ["workflow", false],
    ]);
  });

  it("clears a latched workflow badge when the session exits without a matching workflow_done", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "exited", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["workflow", true],
      ["workflow", false],
    ]);
  });

  it("fires onBackgroundActivity('watch', true) on watch_start, and does not emit a SessionEvent", () => {
    const emitted: unknown[] = [];
    const backgroundActivity: unknown[] = [];
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, {
      emit: (e) => emitted.push(e),
      onBackgroundActivity: (source, present) => backgroundActivity.push([source, present]),
    });
    expect(emitted).toEqual([]);
    expect(backgroundActivity).toEqual([["watch", true]]);
  });

  it("fires onBackgroundActivity('watch', false) once the last pending watch_done lands", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "watch_done", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["watch", true],
      ["watch", false],
    ]);
  });

  it("does not clear the badge when one of two overlapping artifact watches is unwatched", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/b" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "watch_done", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity }); // a unwatched — b still watched
    expect(backgroundActivity).toEqual([["watch", true]]); // only the initial true — no premature false
    applyStatusEvent("a:0", "watch_done", { toolTarget: "https://claude.ai/b" }, { emit: () => {}, onBackgroundActivity }); // b unwatched too
    expect(backgroundActivity).toEqual([
      ["watch", true],
      ["watch", false],
    ]);
  });

  it("does not clear the badge when unwatching a URL that was never watched (regression: mismatched unwatch)", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "watch_done", { toolTarget: "https://claude.ai/other" }, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([["watch", true]]); // no false — "a" is still watched
  });

  it("does not re-fire onBackgroundActivity for a repeat watch_start on the same URL", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([["watch", true]]);
  });

  it("clears a latched watch badge on a new turn (started) even without a matching watch_done", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["watch", true],
      ["watch", false],
    ]);
  });

  it("clears a latched watch badge when the session exits without a matching watch_done", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "watch_start", { toolTarget: "https://claude.ai/a" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "exited", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["watch", true],
      ["watch", false],
    ]);
  });

  it("fires onBackgroundActivity('monitor', true) on monitor_start, and does not emit a SessionEvent", () => {
    const emitted: unknown[] = [];
    const backgroundActivity: unknown[] = [];
    applyStatusEvent("a:0", "monitor_start", {}, {
      emit: (e) => emitted.push(e),
      onBackgroundActivity: (source, present) => backgroundActivity.push([source, present]),
    });
    expect(emitted).toEqual([]);
    expect(backgroundActivity).toEqual([["monitor", true]]);
  });

  it("does not re-fire onBackgroundActivity for a second, overlapping monitor_start", () => {
    // pendingMonitor is a flag, not a count — a second watch starting while
    // one is already active is not a state transition to report again.
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "monitor_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "monitor_start", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([["monitor", true]]);
  });

  it("clears a latched monitor badge on a new turn (started) — there is no monitor_done event at all", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "monitor_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["monitor", true],
      ["monitor", false],
    ]);
  });

  it("clears a latched monitor badge when the session exits", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "monitor_start", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "exited", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([
      ["monitor", true],
      ["monitor", false],
    ]);
  });

  it("never fires onBackgroundActivity for an ordinary status event", () => {
    const backgroundActivity: unknown[] = [];
    const onBackgroundActivity = (source: string, present: boolean) => backgroundActivity.push([source, present]);
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "done", {}, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "tool", { toolName: "Edit" }, { emit: () => {}, onBackgroundActivity });
    applyStatusEvent("a:0", "subagent_start", {}, { emit: () => {}, onBackgroundActivity });
    expect(backgroundActivity).toEqual([]);
  });

  it("is a no-op when onBackgroundActivity is omitted (callers with only emit are unaffected)", () => {
    expect(() => applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {} })).not.toThrow();
  });
});

describe("applyStatusEvent — onScheduledChange callback", () => {
  beforeEach(() => __resetPendingStateCache());

  it("fires onScheduledChange(true) on scheduled_on, and does not emit a SessionEvent or onBackgroundActivity", () => {
    const emitted: unknown[] = [];
    const backgroundActivity: unknown[] = [];
    const scheduledChanges: boolean[] = [];
    applyStatusEvent("a:0", "scheduled_on", {}, {
      emit: (e) => emitted.push(e),
      onBackgroundActivity: (source, present) => backgroundActivity.push([source, present]),
      onScheduledChange: (scheduled) => scheduledChanges.push(scheduled),
    });
    expect(emitted).toEqual([]);
    expect(backgroundActivity).toEqual([]);
    expect(scheduledChanges).toEqual([true]);
  });

  it("fires onScheduledChange(false) on scheduled_off", () => {
    const scheduledChanges: boolean[] = [];
    const onScheduledChange = (scheduled: boolean) => scheduledChanges.push(scheduled);
    applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "scheduled_off", {}, { emit: () => {}, onScheduledChange });
    expect(scheduledChanges).toEqual([true, false]);
  });

  it("does not re-fire onScheduledChange for a repeat scheduled_on (re-arming an already-armed schedule)", () => {
    const scheduledChanges: boolean[] = [];
    const onScheduledChange = (scheduled: boolean) => scheduledChanges.push(scheduled);
    applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {}, onScheduledChange });
    expect(scheduledChanges).toEqual([true]);
  });

  it("does not fire onScheduledChange for an unmatched scheduled_off (already unarmed)", () => {
    const scheduledChanges: boolean[] = [];
    applyStatusEvent("a:0", "scheduled_off", {}, {
      emit: () => {},
      onScheduledChange: (scheduled) => scheduledChanges.push(scheduled),
    });
    expect(scheduledChanges).toEqual([]);
  });

  it("clears a latched schedule on a new turn (started) even without a matching scheduled_off", () => {
    const scheduledChanges: boolean[] = [];
    const onScheduledChange = (scheduled: boolean) => scheduledChanges.push(scheduled);
    applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onScheduledChange });
    expect(scheduledChanges).toEqual([true, false]);
  });

  it("clears a latched schedule when the session exits without a matching scheduled_off", () => {
    const scheduledChanges: boolean[] = [];
    const onScheduledChange = (scheduled: boolean) => scheduledChanges.push(scheduled);
    applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "exited", {}, { emit: () => {}, onScheduledChange });
    expect(scheduledChanges).toEqual([true, false]);
  });

  it("never fires onScheduledChange for an ordinary status event", () => {
    const scheduledChanges: boolean[] = [];
    const onScheduledChange = (scheduled: boolean) => scheduledChanges.push(scheduled);
    applyStatusEvent("a:0", "started", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "done", {}, { emit: () => {}, onScheduledChange });
    applyStatusEvent("a:0", "workflow_start", {}, { emit: () => {}, onScheduledChange });
    expect(scheduledChanges).toEqual([]);
  });

  it("is a no-op when onScheduledChange is omitted (callers without it are unaffected)", () => {
    expect(() => applyStatusEvent("a:0", "scheduled_on", {}, { emit: () => {} })).not.toThrow();
  });
});

describe("applyStatusEvent — done debounce", () => {
  beforeEach(() => {
    __resetPendingStateCache();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("does not emit done synchronously", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    expect(emit).not.toHaveBeenCalled();
  });

  it("emits done once the debounce window elapses undisturbed", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
  });

  it("cancels a pending done when another event arrives for the same session before the window elapses (flicker case)", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    applyStatusEvent("a:0", "started", {}, { emit });
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith("started");
    expect(emit).not.toHaveBeenCalledWith("done");
  });

  it("keeps two ptyIds' done debounce timers independent", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    applyStatusEvent("b:0", "started", {}, { emit });
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
    expect(emit).toHaveBeenCalledWith("started");
  });

  it("debounces a done replayed from the subagent-deferral path too", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "subagent_start", {}, { emit });
    applyStatusEvent("a:0", "done", {}, { emit }); // deferred by pendingSubagents, not yet a "done" to debounce
    applyStatusEvent("a:0", "subagent_done", {}, { emit }); // replays "done" — now debounced
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
  });

  it("does not cancel a pending done on a metadata-only event that correlates to no transition ('tool')", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    applyStatusEvent("a:0", "tool", { toolName: "Bash" }, { emit });
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
  });

  it("regression: an unmatched subagent_done (remote host, no matching subagent_start) does not cancel a pending done", () => {
    // status_integration.rs documents this as expected on remote hosts:
    // subagent_start needs the PreToolUse relay, which is skipped remotely,
    // while subagent_done (no relay needed) still installs — so a remote
    // session's "done" can be immediately followed by an unmatched
    // subagent_done. That must not silently drop the done transition.
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    applyStatusEvent("a:0", "subagent_done", {}, { emit }); // nothing pending — correlates to no transition
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
  });

  it("clearPendingState cancels a still-pending debounced done", () => {
    const emit = vi.fn();
    applyStatusEvent("a:0", "done", {}, { emit });
    clearPendingState("a:0");
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).not.toHaveBeenCalled();
  });

  it("does not wedge future turns when a dispatched subagent's start is never matched by a done (denied/interrupted/crashed)", () => {
    // Regression test: subagent_start with no subagent_done (e.g. the Task
    // permission prompt was denied) used to leave pendingSubagents stuck at
    // 1 forever, deferring every later "done" for the rest of the pane's
    // life. A new turn ("started") must fully reset the pending state.
    const emit = vi.fn();
    applyStatusEvent("a:0", "subagent_start", {}, { emit });
    applyStatusEvent("a:0", "done", {}, { emit }); // deferred, never replayed
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).not.toHaveBeenCalledWith("done");

    applyStatusEvent("a:0", "started", {}, { emit });
    expect(emit).toHaveBeenCalledWith("started");
    applyStatusEvent("a:0", "done", {}, { emit }); // not stuck deferred anymore
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledWith("done");
  });
});

describe("subscribePaneStatusEvents — single-owner correlation fan-out", () => {
  beforeEach(() => {
    __resetPendingStateCache();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("notifies a registered pane listener with the same event delivered to the caller's emit", () => {
    const storeEmit = vi.fn();
    const paneListener = vi.fn();
    subscribePaneStatusEvents("a:0", paneListener);
    applyStatusEvent("a:0", "blocked", {}, { emit: storeEmit });
    expect(storeEmit).toHaveBeenCalledWith("blocked");
    expect(paneListener).toHaveBeenCalledWith("blocked");
  });

  it("notifies multiple registered pane listeners for the same ptyId", () => {
    const storeEmit = vi.fn();
    const paneA = vi.fn();
    const paneB = vi.fn();
    subscribePaneStatusEvents("a:0", paneA);
    subscribePaneStatusEvents("a:0", paneB);
    applyStatusEvent("a:0", "blocked", {}, { emit: storeEmit });
    expect(paneA).toHaveBeenCalledWith("blocked");
    expect(paneB).toHaveBeenCalledWith("blocked");
  });

  it("the returned unsubscribe stops further notifications for that listener only", () => {
    const storeEmit = vi.fn();
    const staying = vi.fn();
    const leaving = vi.fn();
    subscribePaneStatusEvents("a:0", staying);
    const unsubscribe = subscribePaneStatusEvents("a:0", leaving);
    unsubscribe();
    applyStatusEvent("a:0", "blocked", {}, { emit: storeEmit });
    expect(staying).toHaveBeenCalledWith("blocked");
    expect(leaving).not.toHaveBeenCalled();
  });

  it("does not notify a listener registered for a different ptyId", () => {
    const storeEmit = vi.fn();
    const listener = vi.fn();
    subscribePaneStatusEvents("b:0", listener);
    applyStatusEvent("a:0", "blocked", {}, { emit: storeEmit });
    expect(listener).not.toHaveBeenCalled();
  });

  it("regression: a stale unsubscribe from a fully-drained-then-recreated Set does not silently deafen the new subscriber", () => {
    // The bug: unsubscribe closed over the Set instance from subscribe time.
    // A drains-to-empty (dropping the map entry) then B subscribes for the
    // SAME ptyId (a fresh Set), then A's stale unsubscribe fires again —
    // the buggy version deleted the live Set out from under B.
    const storeEmit = vi.fn();
    const a = vi.fn();
    const b = vi.fn();
    const unsubscribeA = subscribePaneStatusEvents("a:0", a);
    unsubscribeA(); // drains a:0's Set to empty, removes the map entry
    subscribePaneStatusEvents("a:0", b); // fresh Set for the same ptyId
    unsubscribeA(); // stale — must be a no-op against the new Set
    applyStatusEvent("a:0", "blocked", {}, { emit: storeEmit });
    expect(b).toHaveBeenCalledWith("blocked");
  });

  it("delivers a debounced done to pane listeners only once it commits", () => {
    const storeEmit = vi.fn();
    const paneListener = vi.fn();
    subscribePaneStatusEvents("a:0", paneListener);
    applyStatusEvent("a:0", "done", {}, { emit: storeEmit });
    expect(paneListener).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(paneListener).toHaveBeenCalledWith("done");
  });

  it("regression: a second independent caller applying the same raw event no longer corrupts correlation or drops a replayed done", () => {
    // Before single-owner correlation, both usePtySession's per-pane
    // subscription and globalStatusListener's app-lifetime subscription
    // called applyStatusEvent themselves for the SAME raw event. The second
    // call ran correlateStatusEvent against state the first call had already
    // mutated, and its unconditional cancelPendingDone at the top of
    // applyStatusEvent killed the timer the first call had just armed —
    // silently dropping a subagent-deferred "done" for good. Now there is
    // exactly one caller (simulated here); a pane only ever subscribes via
    // subscribePaneStatusEvents and never re-runs correlation itself.
    const storeEmit = vi.fn();
    const paneListener = vi.fn();
    subscribePaneStatusEvents("a:0", paneListener);

    applyStatusEvent("a:0", "subagent_start", {}, { emit: storeEmit });
    applyStatusEvent("a:0", "done", {}, { emit: storeEmit }); // deferred by pendingSubagents
    applyStatusEvent("a:0", "subagent_done", {}, { emit: storeEmit }); // replays "done", now debounced

    vi.advanceTimersByTime(DONE_DEBOUNCE_MS);
    expect(storeEmit).toHaveBeenCalledWith("done");
    expect(paneListener).toHaveBeenCalledWith("done");
  });
});
