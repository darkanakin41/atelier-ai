import { describe, it, expect } from "vitest";
import { reduceStatus, aggregateStatus, needsCloseConfirm, statusAccentColor, type SessionStatus } from "./sessionStatus";

describe("reduceStatus (agent)", () => {
  it("started -> working", () => {
    expect(reduceStatus("idle", "started", "agent")).toBe("working");
  });
  it("working + blocked -> blocked", () => {
    expect(reduceStatus("working", "blocked", "agent")).toBe("blocked");
  });
  it("working + done -> done", () => {
    expect(reduceStatus("working", "done", "agent")).toBe("done");
  });
  it("blocked + done is ignored (stays blocked)", () => {
    expect(reduceStatus("blocked", "done", "agent")).toBe("blocked");
  });
  it("done + focused -> idle", () => {
    expect(reduceStatus("done", "focused", "agent")).toBe("idle");
  });
  it("working + focused stays working", () => {
    expect(reduceStatus("working", "focused", "agent")).toBe("working");
  });
  it("blocked + focused stays blocked", () => {
    expect(reduceStatus("blocked", "focused", "agent")).toBe("blocked");
  });
  it("submitted -> working from any non-exited state", () => {
    expect(reduceStatus("blocked", "submitted", "agent")).toBe("working");
    expect(reduceStatus("done", "submitted", "agent")).toBe("working");
    expect(reduceStatus("idle", "submitted", "agent")).toBe("working");
  });
  it("exited is terminal", () => {
    expect(reduceStatus("working", "exited", "agent")).toBe("exited");
    expect(reduceStatus("exited", "submitted", "agent")).toBe("exited");
    expect(reduceStatus("exited", "started", "agent")).toBe("working"); // restart/reset
  });
});

describe("reduceStatus (terminal)", () => {
  it("ignores agent events; only working/exited", () => {
    expect(reduceStatus("working", "blocked", "terminal")).toBe("working");
    expect(reduceStatus("working", "done", "terminal")).toBe("working");
    expect(reduceStatus("working", "exited", "terminal")).toBe("exited");
    expect(reduceStatus("exited", "started", "terminal")).toBe("working");
  });
});

describe("reduceStatus (watch)", () => {
  it("stays unchanged for a watch-kind session regardless of event", () => {
    expect(reduceStatus("idle", "submitted", "watch")).toBe("idle");
    expect(reduceStatus("working", "blocked", "watch")).toBe("working");
  });

  it("still transitions to exited for a watch-kind session", () => {
    expect(reduceStatus("working", "exited", "watch")).toBe("exited");
  });
});

describe("reduceStatus (script)", () => {
  it("behaves like agent: started -> working, exited -> exited", () => {
    expect(reduceStatus("idle", "started", "script")).toBe("working");
    expect(reduceStatus("working", "exited", "script")).toBe("exited");
    expect(reduceStatus("exited", "started", "script")).toBe("working");
  });
});

describe("aggregateStatus", () => {
  const agent = (status: SessionStatus) => ({ status, kind: "agent" as const });
  it("blocked beats everything", () => {
    expect(aggregateStatus([agent("working"), agent("blocked"), agent("done")])).toBe("blocked");
  });
  it("done beats working and idle", () => {
    expect(aggregateStatus([agent("working"), agent("done"), agent("idle")])).toBe("done");
  });
  it("working beats idle", () => {
    expect(aggregateStatus([agent("idle"), agent("working")])).toBe("working");
  });
  it("all idle -> idle", () => {
    expect(aggregateStatus([agent("idle"), agent("idle")])).toBe("idle");
  });
  it("ignores exited unless all exited", () => {
    expect(aggregateStatus([agent("exited"), agent("working")])).toBe("working");
    expect(aggregateStatus([agent("exited"), agent("exited")])).toBe("exited");
  });
  it("empty -> idle", () => {
    expect(aggregateStatus([])).toBe("idle");
  });
});

describe("needsCloseConfirm", () => {
  it("requires confirmation while working", () => {
    expect(needsCloseConfirm("working")).toBe(true);
  });
  it("requires confirmation while blocked", () => {
    expect(needsCloseConfirm("blocked")).toBe(true);
  });
  it("does not require confirmation when idle", () => {
    expect(needsCloseConfirm("idle")).toBe(false);
  });
  it("does not require confirmation when done", () => {
    expect(needsCloseConfirm("done")).toBe(false);
  });
  it("does not require confirmation when exited", () => {
    expect(needsCloseConfirm("exited")).toBe(false);
  });
});

describe("statusAccentColor", () => {
  it("returns the amber var for blocked", () => {
    expect(statusAccentColor("blocked")).toBe("var(--amber)");
  });
  it("returns the pulse var for working", () => {
    expect(statusAccentColor("working")).toBe("var(--pulse)");
  });
  it("returns the sky var for done", () => {
    expect(statusAccentColor("done")).toBe("var(--sky)");
  });
  it("returns the destructive var for exited", () => {
    expect(statusAccentColor("exited")).toBe("var(--destructive)");
  });
  it("returns transparent for idle", () => {
    expect(statusAccentColor("idle")).toBe("transparent");
  });
});
