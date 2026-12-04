import { describe, it, expect } from "vitest";
import {
  reduceStatus,
  aggregateStatus,
  needsCloseConfirm,
  closeConfirmCopy,
  statusAccentColor,
  statusDescription,
  countByStatus,
  addBackgroundSource,
  removeBackgroundSource,
  type SessionStatus,
  type SessionKind,
  type BackgroundSource,
} from "./sessionStatus";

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
  it("working beats done and idle", () => {
    expect(aggregateStatus([agent("done"), agent("working"), agent("idle")])).toBe("working");
  });
  it("done beats idle", () => {
    expect(aggregateStatus([agent("idle"), agent("done")])).toBe("done");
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
  it("requires confirmation when done (output may still be useful)", () => {
    expect(needsCloseConfirm("done")).toBe(true);
  });
  it("does not require confirmation when exited", () => {
    expect(needsCloseConfirm("exited")).toBe(false);
  });
});

describe("closeConfirmCopy", () => {
  it("warns that a working agent will be terminated", () => {
    expect(closeConfirmCopy("working")).toEqual({
      title: "Close running session?",
      description: "The agent is still working. Closing will terminate it.",
    });
  });

  it("warns that a blocked agent waiting on the user will be terminated", () => {
    expect(closeConfirmCopy("blocked")).toEqual({
      title: "Close running session?",
      description: "The agent is waiting on you. Closing will terminate it.",
    });
  });

  it("uses a distinct title and discards-output warning for done", () => {
    expect(closeConfirmCopy("done")).toEqual({
      title: "Close finished session?",
      description: "The agent has finished, but its output may still be useful. Closing the pane discards it.",
    });
  });

  it("falls back to the generic copy for statuses that don't confirm", () => {
    for (const status of ["idle", "exited"] as SessionStatus[]) {
      expect(closeConfirmCopy(status)).toEqual({
        title: "Close running session?",
        description: "The agent process will be terminated.",
      });
    }
  });
});

describe("statusAccentColor", () => {  it("returns the signal-amber var for blocked", () => {
    expect(statusAccentColor("blocked")).toBe("var(--signal-amber)");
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

describe("countByStatus", () => {
  const s = (status: SessionStatus) => ({ status });
  it("counts only sessions matching the requested status", () => {
    expect(countByStatus([s("blocked"), s("working"), s("blocked")], "blocked")).toBe(2);
  });
  it("returns 0 when nothing matches", () => {
    expect(countByStatus([s("working"), s("idle")], "blocked")).toBe(0);
  });
  it("returns 0 for an empty list", () => {
    expect(countByStatus([], "blocked")).toBe(0);
  });
});

describe("addBackgroundSource / removeBackgroundSource", () => {
  it("adds a source to an empty list", () => {
    expect(addBackgroundSource([], "subagent")).toEqual(["subagent"]);
  });

  it("adds a second, distinct source", () => {
    expect(addBackgroundSource(["subagent"], "shell")).toEqual(["subagent", "shell"]);
  });

  it("adding an already-present source is a no-op — same array reference, no re-render for a store subscriber", () => {
    const sources: BackgroundSource[] = ["subagent"];
    const result = addBackgroundSource(sources, "subagent");
    expect(result).toEqual(["subagent"]);
    expect(result).toBe(sources);
  });

  it("does not mutate the input array", () => {
    const sources: BackgroundSource[] = ["subagent"];
    const result = addBackgroundSource(sources, "shell");
    expect(sources).toEqual(["subagent"]);
    expect(result).not.toBe(sources);
  });

  it("removes a present source", () => {
    expect(removeBackgroundSource(["subagent", "shell"], "subagent")).toEqual(["shell"]);
  });

  it("removing an absent source is a no-op — same array reference, no re-render for a store subscriber", () => {
    const sources: BackgroundSource[] = ["subagent"];
    const result = removeBackgroundSource(sources, "workflow");
    expect(result).toEqual(["subagent"]);
    expect(result).toBe(sources);
  });

  it("removing from an empty list stays empty and returns the same reference", () => {
    const sources: BackgroundSource[] = [];
    expect(removeBackgroundSource(sources, "monitor")).toBe(sources);
  });

  it("does not mutate the input array", () => {
    const sources: BackgroundSource[] = ["subagent", "watch"];
    const result = removeBackgroundSource(sources, "watch");
    expect(sources).toEqual(["subagent", "watch"]);
    expect(result).not.toBe(sources);
  });
});

describe("aggregateStatus / countByStatus are unaffected by a session also carrying backgroundActivity", () => {
  it("aggregateStatus ignores an extra backgroundActivity field on the session shape", () => {
    const sessions = [
      { status: "working" as SessionStatus, kind: "agent" as SessionKind, backgroundActivity: ["subagent"] as BackgroundSource[] },
      { status: "idle" as SessionStatus, kind: "agent" as SessionKind, backgroundActivity: [] as BackgroundSource[] },
    ];
    expect(aggregateStatus(sessions)).toBe("working");
  });

  it("countByStatus ignores an extra backgroundActivity field on the session shape", () => {
    const sessions = [
      { status: "blocked" as SessionStatus, backgroundActivity: ["shell"] as BackgroundSource[] },
      { status: "working" as SessionStatus, backgroundActivity: [] as BackgroundSource[] },
    ];
    expect(countByStatus(sessions, "blocked")).toBe(1);
  });
});

describe("statusDescription", () => {
  it.each([
    ["working", "Working"],
    ["blocked", "Needs your input"],
    ["done", "Done — focus the pane to acknowledge (it then turns idle)"],
    ["idle", "Idle — done and seen"],
    ["exited", "Process exited (code unknown)"],
  ] as [SessionStatus, string][])("describes %s", (status, text) => {
    expect(statusDescription(status)).toBe(text);
  });

  it("describes a clean exit", () => {
    expect(statusDescription("exited", 0)).toBe("Process exited cleanly (code 0)");
  });

  it("describes a failed exit with its code", () => {
    expect(statusDescription("exited", 2)).toBe("Process exited with an error (code 2)");
  });
});
