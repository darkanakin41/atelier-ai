import { describe, expect, it } from "vitest";
import {
  joinWrappedLines,
  parseSubagentTree,
  subagentDisplayStatus,
  subagentStatusDot,
  subagentTreesEqual,
} from "./subagentTree";

describe("parseSubagentTree", () => {
  it("returns an empty tree for content with no Task invocations", () => {
    expect(parseSubagentTree("")).toEqual([]);
    expect(parseSubagentTree("some output\nmore output")).toEqual([]);
  });

  it("detects a running task with no result line yet", () => {
    const nodes = parseSubagentTree("⏺ Task(Refactor auth module)");
    expect(nodes).toEqual([{ label: "Refactor auth module", status: "running" }]);
  });

  it("detects a running task followed by an unrelated non-result line", () => {
    const nodes = parseSubagentTree("⏺ Task(Refactor auth module)\nsome other output");
    expect(nodes).toEqual([{ label: "Refactor auth module", status: "running" }]);
  });

  it("detects a done task from its ⎿ result line", () => {
    const nodes = parseSubagentTree(
      "⏺ Task(Review PR)\n  ⎿ Done (12 tool uses · 4.2k tokens · 45s)",
    );
    expect(nodes).toEqual([
      { label: "Review PR", status: "done", detail: "Done (12 tool uses · 4.2k tokens · 45s)" },
    ]);
  });

  it("detects a failed task from an Error result line", () => {
    const nodes = parseSubagentTree("⏺ Task(Run migration)\n  ⎿ Error: connection refused");
    expect(nodes).toEqual([
      { label: "Run migration", status: "failed", detail: "Error: connection refused" },
    ]);
  });

  it("detects a failed task from a Failed result line", () => {
    const nodes = parseSubagentTree("⏺ Task(Run migration)\n  ⎿ Failed after 3 attempts");
    expect(nodes).toEqual([
      { label: "Run migration", status: "failed", detail: "Failed after 3 attempts" },
    ]);
  });

  it("treats a result line that isn't done/error/failed as still running", () => {
    const nodes = parseSubagentTree("⏺ Task(Long task)\n  ⎿ Running… (12s · 3 tool uses)");
    expect(nodes).toEqual([
      { label: "Long task", status: "running", detail: "Running… (12s · 3 tool uses)" },
    ]);
  });

  it("collects multiple distinct tasks in order", () => {
    const content = [
      "⏺ Task(First task)",
      "  ⎿ Done (1 tool use · 1s)",
      "⏺ Task(Second task)",
    ].join("\n");
    expect(parseSubagentTree(content)).toEqual([
      { label: "First task", status: "done", detail: "Done (1 tool use · 1s)" },
      { label: "Second task", status: "running" },
    ]);
  });

  it("collapses repeated invocations of the same label, keeping the latest state", () => {
    const content = [
      "⏺ Task(Repeated task)",
      "  ⎿ Done (1 tool use · 1s)",
      "⏺ Task(Repeated task)",
    ].join("\n");
    const nodes = parseSubagentTree(content);
    expect(nodes).toEqual([{ label: "Repeated task", status: "running" }]);
  });

  it("ignores a Task call with an empty description", () => {
    expect(parseSubagentTree("⏺ Task()")).toEqual([]);
  });

  it("trims surrounding whitespace on the spawn line", () => {
    const nodes = parseSubagentTree("   ⏺ Task(Indented task)   ");
    expect(nodes).toEqual([{ label: "Indented task", status: "running" }]);
  });

  it("ignores ⎿ result lines that aren't paired with a spawn line", () => {
    const nodes = parseSubagentTree("some tool output\n  ⎿ Done (unrelated)");
    expect(nodes).toEqual([]);
  });

  it("detects a task whose description contains parentheses", () => {
    const nodes = parseSubagentTree("⏺ Task(fix parseFoo() bug)");
    expect(nodes).toEqual([{ label: "fix parseFoo() bug", status: "running" }]);
  });

  it("detects a task with nested parentheses in its description", () => {
    const nodes = parseSubagentTree("⏺ Task(handle (edge case) in parser)");
    expect(nodes).toEqual([{ label: "handle (edge case) in parser", status: "running" }]);
  });
});

describe("joinWrappedLines", () => {
  it("joins consecutive lines with a newline when none are wrapped", () => {
    const lines = [
      { text: "⏺ Task(First task)", isWrapped: false },
      { text: "some other output", isWrapped: false },
    ];
    expect(joinWrappedLines(lines)).toBe("⏺ Task(First task)\nsome other output");
  });

  it("concatenates a wrapped continuation row onto the previous logical line", () => {
    const lines = [
      { text: "⏺ Task(Refactor the very long authentication ", isWrapped: false },
      { text: "module across the codebase)", isWrapped: true },
    ];
    expect(joinWrappedLines(lines)).toBe(
      "⏺ Task(Refactor the very long authentication module across the codebase)",
    );
  });

  it("rejoins a wrapped Task line so parseSubagentTree can match it", () => {
    const lines = [
      { text: "⏺ Task(Refactor the very long authentication ", isWrapped: false },
      { text: "module across the codebase)", isWrapped: true },
    ];
    const nodes = parseSubagentTree(joinWrappedLines(lines));
    expect(nodes).toEqual([
      { label: "Refactor the very long authentication module across the codebase", status: "running" },
    ]);
  });

  it("does not treat the first line as wrapped even if isWrapped is true", () => {
    const lines = [{ text: "continuation with nothing before it", isWrapped: true }];
    expect(joinWrappedLines(lines)).toBe("continuation with nothing before it");
  });

  it("returns an empty string for no lines", () => {
    expect(joinWrappedLines([])).toBe("");
  });
});

describe("subagentTreesEqual", () => {
  it("returns true for two empty trees", () => {
    expect(subagentTreesEqual([], [])).toBe(true);
  });

  it("returns false when lengths differ", () => {
    expect(subagentTreesEqual([], [{ label: "a", status: "running" }])).toBe(false);
  });

  it("returns true for structurally identical trees", () => {
    const a = [{ label: "a", status: "done" as const, detail: "x" }];
    const b = [{ label: "a", status: "done" as const, detail: "x" }];
    expect(subagentTreesEqual(a, b)).toBe(true);
  });

  it("returns false when a label differs", () => {
    const a = [{ label: "a", status: "running" as const }];
    const b = [{ label: "b", status: "running" as const }];
    expect(subagentTreesEqual(a, b)).toBe(false);
  });

  it("returns false when a status differs", () => {
    const a = [{ label: "a", status: "running" as const }];
    const b = [{ label: "a", status: "done" as const }];
    expect(subagentTreesEqual(a, b)).toBe(false);
  });

  it("returns false when a detail differs", () => {
    const a = [{ label: "a", status: "done" as const, detail: "x" }];
    const b = [{ label: "a", status: "done" as const, detail: "y" }];
    expect(subagentTreesEqual(a, b)).toBe(false);
  });
});

describe("subagentDisplayStatus", () => {
  it("is 'failed' regardless of parentBlocked", () => {
    const node = { label: "a", status: "failed" as const };
    expect(subagentDisplayStatus(node, true)).toBe("failed");
    expect(subagentDisplayStatus(node, false)).toBe("failed");
  });

  it("is 'done' regardless of parentBlocked", () => {
    const node = { label: "a", status: "done" as const };
    expect(subagentDisplayStatus(node, true)).toBe("done");
    expect(subagentDisplayStatus(node, false)).toBe("done");
  });

  it("is 'waiting' when running and the parent session is blocked", () => {
    const node = { label: "a", status: "running" as const };
    expect(subagentDisplayStatus(node, true)).toBe("waiting");
  });

  it("is 'running' when running and the parent session is not blocked", () => {
    const node = { label: "a", status: "running" as const };
    expect(subagentDisplayStatus(node, false)).toBe("running");
  });
});

describe("subagentStatusDot", () => {
  it("maps each display status onto the SessionStatus palette", () => {
    expect(subagentStatusDot("running")).toBe("working");
    expect(subagentStatusDot("waiting")).toBe("blocked");
    expect(subagentStatusDot("done")).toBe("done");
    expect(subagentStatusDot("failed")).toBe("exited");
  });
});
