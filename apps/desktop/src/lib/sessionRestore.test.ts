import { describe, it, expect } from "vitest";
import { toBlueprint, rehydrate, type RestorableLayout } from "./sessionRestore";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

const layout = (sessions: { sessionId: string; kind: "agent" | "terminal"; name?: string }[], activeSessionId = "", direction: "horizontal" | "vertical" = "horizontal"): WorkspaceLayout =>
  ({ sessions: sessions.map((s) => ({ ...s, status: "working" as const })), direction, activeSessionId });

describe("toBlueprint", () => {
  it("captures kind/name/order, direction, and the active index", () => {
    const l = layout(
      [{ sessionId: "a", kind: "agent", name: "build" }, { sessionId: "b", kind: "terminal" }],
      "b",
      "vertical",
    );
    expect(toBlueprint(l)).toEqual({
      sessions: [{ kind: "agent", name: "build" }, { kind: "terminal", name: undefined }],
      direction: "vertical",
      activeIndex: 1,
    });
  });
  it("activeIndex is -1 when the active id is not found", () => {
    expect(toBlueprint(layout([{ sessionId: "a", kind: "agent" }], "missing")).activeIndex).toBe(-1);
  });
  it("captures pane sizes", () => {
    const l = layout([{ sessionId: "a", kind: "agent" }, { sessionId: "b", kind: "agent" }], "a");
    l.sizes = [0.7, 0.3];
    expect(toBlueprint(l).sizes).toEqual([0.7, 0.3]);
  });
});

describe("rehydrate", () => {
  const bp: RestorableLayout = {
    sessions: [{ kind: "agent", name: "build" }, { kind: "terminal" }],
    direction: "vertical",
    activeIndex: 1,
  };
  it("creates fresh working sessions preserving kind/name/order", () => {
    const { sessions } = rehydrate(bp);
    expect(sessions.map((s) => ({ kind: s.kind, name: s.name, status: s.status, epoch: s.epoch }))).toEqual([
      { kind: "agent", name: "build", status: "working", epoch: 0 },
      { kind: "terminal", name: undefined, status: "working", epoch: 0 },
    ]);
  });
  it("mints unique session ids", () => {
    const { sessions } = rehydrate(bp);
    expect(sessions[0].sessionId).not.toBe(sessions[1].sessionId);
    expect(sessions[0].sessionId).toBeTruthy();
  });
  it("activeSessionId maps to the session at activeIndex", () => {
    const { sessions, activeSessionId } = rehydrate(bp);
    expect(activeSessionId).toBe(sessions[1].sessionId);
  });
  it("activeSessionId is empty when activeIndex is -1 or out of range", () => {
    expect(rehydrate({ ...bp, activeIndex: -1 }).activeSessionId).toBe("");
    expect(rehydrate({ ...bp, activeIndex: 9 }).activeSessionId).toBe("");
  });
  it("returns no sessions and an empty active id for an empty blueprint", () => {
    expect(rehydrate({ sessions: [], direction: "horizontal", activeIndex: 0 })).toEqual({
      sessions: [],
      activeSessionId: "",
      sizes: [],
    });
  });
  it("restores pane sizes from the blueprint", () => {
    expect(rehydrate({ ...bp, sizes: [0.7, 0.3] }).sizes).toEqual([0.7, 0.3]);
  });
  it("normalizes missing or stale sizes to equal", () => {
    expect(rehydrate(bp).sizes).toEqual([0.5, 0.5]); // bp carries no sizes
    expect(rehydrate({ ...bp, sizes: [0.9] }).sizes).toEqual([0.5, 0.5]); // wrong length
  });
});

describe("toBlueprint -> rehydrate round-trip", () => {
  it("preserves pane size ratios across a persist/restore cycle", () => {
    const l = layout(
      [{ sessionId: "a", kind: "agent" }, { sessionId: "b", kind: "terminal" }],
      "a",
    );
    l.sizes = [0.65, 0.35];
    const restored = rehydrate(toBlueprint(l));
    expect(restored.sizes).toEqual([0.65, 0.35]);
    expect(restored.sessions.map((s) => s.kind)).toEqual(["agent", "terminal"]);
  });
});
