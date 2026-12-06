import { describe, it, expect, vi } from "vitest";
import { diffTransitions, shouldNotify, notificationStatusWord, notificationRowLabel, type NotificationSettings } from "./notifications";
import type { WorkspaceLayout, Session, PaneNode } from "@/lib/workspaceTypes";
import { makeLeaf, collectLeaves } from "@/lib/paneTree";

vi.mock("@/lib/paneTree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paneTree")>();
  return { ...actual, collectLeaves: vi.fn(actual.collectLeaves) };
});

const layout = (sessions: { sessionId: string; status: string }[]): WorkspaceLayout => {
  const leaves = sessions.map((s) => makeLeaf(s as unknown as Session));
  const root: PaneNode | null =
    leaves.length === 0
      ? null
      : leaves.length === 1
      ? leaves[0]
      : { id: "s", type: "split", direction: "horizontal", children: leaves, sizes: leaves.map(() => 1 / leaves.length) };
  return { root, activeSessionId: "" };
};

const ALL_ON: NotificationSettings = {
  enabled: true, onBlocked: true, onDone: true,
  onExited: true,
  toast: true, system: true, systemOnlyWhenUnfocused: true, sound: true,
};

describe("diffTransitions", () => {
  it("detects a session changing into blocked", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w1", sessionId: "s1", status: "blocked" }]);
  });
  it("detects a session changing into done", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "done" }]) };
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w1", sessionId: "s1", status: "done" }]);
  });
  it("detects a session changing into exited", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "exited" }]) };
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w1", sessionId: "s1", status: "exited" }]);
  });
  it("ignores unchanged status (blocked re-fire)", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("ignores newly-created sessions", () => {
    const prev = { w1: layout([]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("ignores transitions into non-trigger states", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("handles multiple workspaces/sessions", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]), w2: layout([{ sessionId: "s2", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]), w2: layout([{ sessionId: "s2", status: "done" }]) };
    expect(diffTransitions(prev, next)).toEqual([
      { workspaceId: "w1", sessionId: "s1", status: "blocked" },
      { workspaceId: "w2", sessionId: "s2", status: "done" },
    ]);
  });

  it("skips walking a workspace whose layout object reference is unchanged (e.g. an unrelated workspace's resize tick)", () => {
    const unchanged = layout([{ sessionId: "s1", status: "working" }]);
    const changed = layout([{ sessionId: "s2", status: "working" }]);
    const prev = { w1: unchanged, w2: changed };
    // w2 gets a new layout object (its actual store-write pattern); w1 keeps
    // the exact same reference, as it does for every workspace the event
    // didn't touch.
    const next = { w1: unchanged, w2: layout([{ sessionId: "s2", status: "blocked" }]) };
    vi.mocked(collectLeaves).mockClear();
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w2", sessionId: "s2", status: "blocked" }]);
    // Only w2's root(s) should have been walked — w1 was skipped entirely.
    for (const call of vi.mocked(collectLeaves).mock.calls) {
      expect(call[0]).not.toBe(unchanged.root);
    }
  });
});

describe("shouldNotify", () => {
  it("nothing when disabled", () => {
    expect(shouldNotify("blocked", "s1", false, "s1", false, { ...ALL_ON, enabled: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("nothing when the trigger toggle is off", () => {
    expect(shouldNotify("blocked", "s1", false, "s1", false, { ...ALL_ON, onBlocked: false })).toEqual({ toast: false, system: false, sound: false });
    expect(shouldNotify("done", "s1", false, "s1", false, { ...ALL_ON, onDone: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("exited is gated by onExited", () => {
    expect(shouldNotify("exited", "s1", false, "s1", false, { ...ALL_ON, onExited: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("exited is not gated by onBlocked/onDone", () => {
    expect(shouldNotify("exited", "s1", false, "s1", false, { ...ALL_ON, onBlocked: false, onDone: false })).toEqual({ toast: false, system: true, sound: true });
  });
  it("exited skips the generic toast only in the active workspace — its pane already toasts locally with exit-code awareness this path lacks", () => {
    expect(shouldNotify("exited", "s1", true, undefined, true, ALL_ON).toast).toBe(false);
  });
  it("exited still toasts in a backgrounded workspace — no pane is mounted there to toast locally", () => {
    expect(shouldNotify("exited", "s1", false, undefined, true, ALL_ON).toast).toBe(true);
  });
  it("suppresses entirely when actively viewing (active workspace, focused pane, window focused)", () => {
    expect(shouldNotify("blocked", "s1", true, "s1", true, ALL_ON)).toEqual({ toast: false, system: false, sound: false });
  });
  it("does not suppress when a different pane in the active workspace has focus", () => {
    // Same workspace, window focused, but the transitioning session isn't the focused pane.
    // system stays off here because systemOnlyWhenUnfocused + a focused window suppress it independently.
    expect(shouldNotify("blocked", "s2", true, "s1", true, ALL_ON)).toEqual({ toast: true, system: false, sound: true });
  });
  it("does not suppress when there is no focused session yet (e.g. empty workspace)", () => {
    expect(shouldNotify("blocked", "s1", true, undefined, true, ALL_ON)).toEqual({ toast: true, system: false, sound: true });
  });
  it("toast only when window focused", () => {
    expect(shouldNotify("blocked", "s1", false, undefined, true, { ...ALL_ON, system: false }).toast).toBe(true);
    expect(shouldNotify("blocked", "s1", false, undefined, false, { ...ALL_ON, system: false }).toast).toBe(false);
  });
  it("system honors systemOnlyWhenUnfocused", () => {
    expect(shouldNotify("blocked", "s1", false, undefined, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(false);
    expect(shouldNotify("blocked", "s1", false, undefined, false, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(true);
    expect(shouldNotify("blocked", "s1", false, undefined, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: false }).system).toBe(true);
  });
  it("sound only when a channel actually delivers", () => {
    expect(shouldNotify("blocked", "s1", false, undefined, false, { ...ALL_ON, toast: false, system: false }).sound).toBe(false);
    expect(shouldNotify("blocked", "s1", false, undefined, false, { ...ALL_ON, toast: false, system: true, systemOnlyWhenUnfocused: true }).sound).toBe(true);
  });
  it("active workspace but unfocused window still notifies via system", () => {
    expect(shouldNotify("blocked", "s1", true, "s1", false, ALL_ON)).toEqual({ toast: false, system: true, sound: true });
  });
  it("sound delivers via the toast channel", () => {
    expect(shouldNotify("blocked", "s1", false, undefined, true, { ...ALL_ON, system: false }).sound).toBe(true);
  });
});

describe("notification words", () => {
  it("maps each status to one word", () => {
    expect(notificationStatusWord("blocked")).toBe("Needs you");
    expect(notificationStatusWord("done")).toBe("Finished");
    expect(notificationStatusWord("exited")).toBe("Exited");
    expect(notificationStatusWord("custom")).toBe("Update");
  });

  it("strips the group's workspace name and the status word from a row", () => {
    expect(notificationRowLabel("Atelier — agent — Needs you", "Atelier", "Needs you")).toBe("agent");
    expect(notificationRowLabel("Atelier — agent — Finished", "Atelier", "Finished")).toBe("agent");
  });

  it("returns an empty string when the event had no pane label", () => {
    expect(notificationRowLabel("Atelier — Finished", "Atelier", "Finished")).toBe("");
  });

  it("leaves a message it can't parse unchanged", () => {
    expect(notificationRowLabel("Some other event", "Atelier", "Finished")).toBe("Some other event");
  });
});
