import { describe, it, expect, beforeEach } from "vitest";
import { useSubagents } from "./subagents";
import type { SubagentNode } from "@/lib/subagentTree";

describe("useSubagents", () => {
  beforeEach(() => {
    useSubagents.setState({ bySession: {} });
  });

  it("setTree stores the tree for a session", () => {
    const nodes: SubagentNode[] = [{ label: "Refactor auth module", status: "running" }];
    useSubagents.getState().setTree("s1", nodes);
    expect(useSubagents.getState().bySession.s1).toEqual(nodes);
  });

  it("setTree overwrites the previous tree for the same session", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    useSubagents.getState().setTree("s1", [{ label: "b", status: "done", detail: "Done" }]);
    expect(useSubagents.getState().bySession.s1).toEqual([{ label: "b", status: "done", detail: "Done" }]);
  });

  it("setTree keeps different sessions independent", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    useSubagents.getState().setTree("s2", [{ label: "b", status: "done" }]);
    expect(useSubagents.getState().bySession.s1).toEqual([{ label: "a", status: "running" }]);
    expect(useSubagents.getState().bySession.s2).toEqual([{ label: "b", status: "done" }]);
  });

  it("setTree is a no-op (same object reference) when the tree is structurally unchanged", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    const stateBefore = useSubagents.getState();
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    expect(useSubagents.getState()).toBe(stateBefore);
  });

  it("clear removes a session's entry", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    useSubagents.getState().clear("s1");
    expect(useSubagents.getState().bySession).not.toHaveProperty("s1");
  });

  it("clear leaves other sessions untouched", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    useSubagents.getState().setTree("s2", [{ label: "b", status: "done" }]);
    useSubagents.getState().clear("s1");
    expect(useSubagents.getState().bySession).not.toHaveProperty("s1");
    expect(useSubagents.getState().bySession.s2).toEqual([{ label: "b", status: "done" }]);
  });

  it("clear is a no-op (same object reference) for an unknown session", () => {
    useSubagents.getState().setTree("s1", [{ label: "a", status: "running" }]);
    const stateBefore = useSubagents.getState();
    useSubagents.getState().clear("nonexistent");
    expect(useSubagents.getState()).toBe(stateBefore);
  });
});
