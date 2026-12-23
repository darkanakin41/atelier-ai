import { describe, it, expect, vi } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";

const { mockWorkspacesState } = vi.hoisted(() => ({
  mockWorkspacesState: { workspaces: [] as unknown[], layouts: {} as Record<string, unknown> },
}));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => mockWorkspacesState } }));

import { useWorkingAgentsConfirm } from "./useWorkingAgentsConfirm";

const CHECKOUT = { folder: "/repo", repoPrefix: "", worktrees: [] };
const agent = (sessionId: string) => ({ id: sessionId, type: "leaf", session: { sessionId, kind: "agent", status: "working" } });

describe("useWorkingAgentsConfirm", () => {
  it("resolves true without a dialog when no agent is at work there", async () => {
    const { result } = renderHook(() => useWorkingAgentsConfirm(CHECKOUT));
    await expect(result.current.confirmIfAgentsWork({ title: "Go?" })).resolves.toBe(true);
  });

  it("counts the agents and names each workspace once", async () => {
    mockWorkspacesState.workspaces = [{ id: "a", name: "web", folder: "/repo/web" }, { id: "b", name: "api", folder: "/repo" }];
    mockWorkspacesState.layouts = {
      a: { root: { id: "s", type: "split", direction: "horizontal", children: [agent("1"), agent("2")] } },
      b: { root: agent("3") },
    };
    const { result } = renderHook(() => useWorkingAgentsConfirm(CHECKOUT));

    act(() => void result.current.confirmIfAgentsWork({ title: "Go?", description: "Files change." }));

    render(result.current.confirmDialogJsx);
    expect(screen.getByRole("alertdialog", { name: "Go?" })).toHaveTextContent("3 agents are working in this folder (web, api). Files change.");
  });
});
