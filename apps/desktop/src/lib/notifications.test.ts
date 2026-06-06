import { describe, it, expect } from "vitest";
import { diffTransitions, shouldNotify, type NotificationSettings } from "./notifications";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

const layout = (sessions: { sessionId: string; status: string }[]): WorkspaceLayout =>
  ({ sessions: sessions as any, direction: "horizontal", activeSessionId: "" });

const ALL_ON: NotificationSettings = {
  enabled: true, onBlocked: true, onDone: true,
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
});

describe("shouldNotify", () => {
  it("nothing when disabled", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, enabled: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("nothing when the trigger toggle is off", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, onBlocked: false })).toEqual({ toast: false, system: false, sound: false });
    expect(shouldNotify("done", false, false, { ...ALL_ON, onDone: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("suppresses entirely when actively viewing (active workspace + focused)", () => {
    expect(shouldNotify("blocked", true, true, ALL_ON)).toEqual({ toast: false, system: false, sound: false });
  });
  it("toast only when window focused", () => {
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, system: false }).toast).toBe(true);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, system: false }).toast).toBe(false);
  });
  it("system honors systemOnlyWhenUnfocused", () => {
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(false);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(true);
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: false }).system).toBe(true);
  });
  it("sound only when a channel actually delivers", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, system: false }).sound).toBe(false);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, system: true, systemOnlyWhenUnfocused: true }).sound).toBe(true);
  });
  it("active workspace but unfocused window still notifies via system", () => {
    expect(shouldNotify("blocked", true, false, ALL_ON)).toEqual({ toast: false, system: true, sound: true });
  });
  it("sound delivers via the toast channel", () => {
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, system: false }).sound).toBe(true);
  });
});
