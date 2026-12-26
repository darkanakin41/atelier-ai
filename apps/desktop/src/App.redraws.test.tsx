import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";
import type { SessionStatus } from "@/lib/sessionStatus";
import { PROJECTS_LANDMARK_LABEL } from "@/lib/projectsLandmark";
import type { MainView } from "@/lib/breadcrumbSegments";

const tauri = vi.hoisted(() => ({
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
  invoke: vi.fn(),
  setTitle: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (event: { payload: unknown }) => void) => {
    const callbacks = tauri.listeners.get(name) ?? new Set();
    tauri.listeners.set(name, callbacks.add(cb));
    return Promise.resolve(() => callbacks.delete(cb));
  },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: () => Promise.resolve(() => {}),
    onResized: () => Promise.resolve(() => {}),
    isMaximized: () => Promise.resolve(false),
    setTitle: tauri.setTitle,
  }),
}));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn(() => Promise.resolve(undefined));
    set = vi.fn(() => Promise.resolve());
    save = vi.fn(() => Promise.resolve());
  },
}));
vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});
vi.mock("@/components/SessionPane", () => ({ SessionPane: () => null }));

const renders = vi.hoisted(() => ({ WorkspacePanel: 0, DiffPanel: 0 }));
vi.mock("@/components/WorkspacePanel", async (importOriginal) => {
  const { countRenders } = await import("@/test/countRenders");
  const { WorkspacePanel } = await importOriginal<typeof import("@/components/WorkspacePanel")>();
  return { WorkspacePanel: countRenders(WorkspacePanel, () => renders.WorkspacePanel++) };
});
vi.mock("@/components/organisms/DiffPanel", async (importOriginal) => {
  const { countRenders } = await import("@/test/countRenders");
  const actual = await importOriginal<typeof import("@/components/organisms/DiffPanel")>();
  return { ...actual, DiffPanel: countRenders(actual.DiffPanel, () => renders.DiffPanel++) };
});

import App from "./App";
import { findLeaf } from "@/lib/paneTree";
import { useAnnouncer } from "@/store/announcer";
import { useProjects } from "@/store/projects";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";

const DIFF = [
  {
    path: "src/a.ts",
    status: "modified",
    staged: false,
    hunks: [{ header: "@@ -1 +1 @@", lines: [{ origin: "+", content: "const a = 1;", oldLineno: null, newLineno: 1 }] }],
  },
];

function workspace(id: string, name: string): Workspace {
  return { id, type: "workbench", name, folder: `/repo/${id}`, folders: [`/repo/${id}`], agentId: "claude", createdAt: 1, sessionCount: 1, projectId: "p1" };
}

function pane(sessionId: string, name: string, status: SessionStatus = "working") {
  return { type: "leaf" as const, session: { sessionId, kind: "agent", status, name } as Session };
}

const LAYOUTS: Record<string, WorkspaceLayout> = {
  front: {
    activeSessionId: "focused",
    root: { type: "split", id: "split", direction: "horizontal", sizes: [0.5, 0.5], children: [pane("focused", "Focused"), pane("sibling", "Sibling")] },
  } as WorkspaceLayout,
  back: { activeSessionId: "hidden", root: pane("hidden", "Hidden pane") } as WorkspaceLayout,
};

async function renderApp(mainView: MainView = { kind: "workspace" }) {
  renders.WorkspacePanel = renders.DiffPanel = 0;
  useSettings.setState((s) => ({ layout: { ...s.layout, mainView } }));
  render(<App />);
  // Past the panel's deferred git status read.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 350)));
  // Otherwise a mock that wraps nothing would pass for a panel left alone.
  if (mainView.kind === "workspace") {
    expect(renders.WorkspacePanel).toBeGreaterThan(0);
    expect(renders.DiffPanel).toBeGreaterThan(0);
  }
}

function sendStatus(sessionId: string, event: string) {
  renders.WorkspacePanel = renders.DiffPanel = 0;
  act(() => {
    for (const cb of tauri.listeners.get("status-event") ?? []) cb({ payload: { id: `${sessionId}:0`, event } });
  });
}

beforeEach(() => {
  tauri.listeners.clear();
  tauri.setTitle.mockClear();
  tauri.invoke.mockReset().mockImplementation((command: string) => {
    if (command === "read_git_diff") return Promise.resolve({ files: DIFF });
    if (command === "read_git_repo_info") return Promise.resolve({ repoPrefix: "" });
    if (command === "update_tray_attention_state") return Promise.resolve();
    return Promise.reject(new Error(`${command} is not stubbed`));
  });
  const noop = () => Promise.resolve();
  useWorkspaces.setState({
    load: noop,
    loaded: true,
    workspaces: [workspace("front", "Front"), workspace("back", "Back")],
    activeId: "front",
    layouts: LAYOUTS,
  });
  useSettings.setState((s) => ({
    load: noop,
    loaded: true,
    layout: { ...s.layout, panelCollapsedByWorkspace: { front: false }, panelActiveTabByWorkspace: { front: "diff" } },
  }));
  useProjects.setState({
    load: noop,
    projects: [{ id: "p1", name: "Project", folders: ["/repo/front", "/repo/back"], defaultAgentId: "claude", createdAt: 1 }],
  });
  useWorkspaceGitSummary.setState({ byWorkspace: {} });
});

afterEach(() => localStorage.clear());

describe("App redraws on a status event", () => {
  it.each([
    ["another workspace", "back", "hidden"],
    ["the same workspace", "front", "sibling"],
  ])("leaves the panel and the diff alone for a background pane of %s", async (_where, workspaceId, sessionId) => {
    await renderApp();
    expect(screen.getAllByTitle("src/a.ts").length).toBeGreaterThan(0);

    sendStatus(sessionId, "blocked");

    expect(findLeaf(useWorkspaces.getState().layouts[workspaceId].root, sessionId)?.session.status).toBe("blocked");
    expect(renders).toEqual({ WorkspacePanel: 0, DiffPanel: 0 });
  });

  it("updates the sidebar, the blocked count and the tray for a background pane", async () => {
    await renderApp();
    const sidebar = within(screen.getByRole("navigation", { name: PROJECTS_LANDMARK_LABEL }));
    expect(sidebar.queryByRole("img", { name: "1 needs you" })).toBeNull();

    sendStatus("hidden", "blocked");

    expect(within(screen.getByRole("banner")).getByRole("button", { name: "1 needs you" })).toBeInTheDocument();
    expect(sidebar.getByRole("img", { name: "1 needs you" })).toBeInTheDocument();
    expect(tauri.invoke).toHaveBeenLastCalledWith("update_tray_attention_state", {
      sessions: [{ workspaceId: "back", sessionId: "hidden", label: "Back — Hidden pane" }],
    });
  });

  it("updates the window title for the focused pane", async () => {
    await renderApp();

    sendStatus("focused", "blocked");

    expect(tauri.setTitle).toHaveBeenLastCalledWith("Focused [Needs you] · Front");
  });

  it("updates Home", async () => {
    await renderApp({ kind: "dashboard" });
    expect(screen.getByRole("row", { name: /^Hidden pane, Working/ })).toBeInTheDocument();

    sendStatus("hidden", "blocked");

    expect(screen.getByRole("row", { name: /^Hidden pane, Needs you/ })).toBeInTheDocument();
  });

  it("updates the Attention Queue", async () => {
    await renderApp({ kind: "attention" });
    expect(screen.getByText(/All clear/)).toBeInTheDocument();

    sendStatus("hidden", "blocked");

    expect(screen.queryByText(/All clear/)).toBeNull();
    expect(screen.getAllByText("Hidden pane").length).toBeGreaterThan(0);
  });
});

describe("App announces a falling needs-you count", () => {
  const { applySessionEvent, closeSession, muteSession } = useWorkspaces.getState();
  const spoken = () => document.querySelector('[aria-live="polite"][aria-atomic="true"]')?.textContent;

  // Messages join when they are close in time, which a slow render must not change.
  beforeEach(() => void vi.spyOn(performance, "now").mockReturnValue(0));
  afterEach(() => void vi.mocked(performance.now).mockRestore());

  async function renderBlocked(...blocked: [workspaceId: string, sessionId: string][]) {
    await renderApp();
    act(() => blocked.forEach(([ws, id]) => applySessionEvent(ws, id, "blocked")));
    act(() => useAnnouncer.setState({ message: "" }));
  }

  it("says how many are left, then that none is", async () => {
    await renderBlocked(["front", "sibling"], ["back", "hidden"]);
    act(() => applySessionEvent("back", "hidden", "submitted"));
    expect(spoken()).toBe("1 needs you");
    act(() => useAnnouncer.setState({ message: "" }));
    act(() => applySessionEvent("front", "sibling", "submitted"));
    expect(spoken()).toBe("No sessions need you");
  });

  it("leaves a rising count to the notification that names the agent", async () => {
    await renderBlocked();
    act(() => applySessionEvent("back", "hidden", "blocked"));
    expect(spoken()).toBe("");
  });

  it("keeps the exit that made the count fall", async () => {
    await renderBlocked(["front", "focused"]);
    act(() => applySessionEvent("front", "focused", "exited", 0));
    expect(spoken()).toBe("Front: Focused — Exited · No sessions need you");
  });

  it("keeps the message of the close that made the count fall", async () => {
    await renderBlocked(["front", "focused"]);
    act(() => {
      closeSession("front", "focused");
      useAnnouncer.getState().announce("Session closed");
    });
    expect(spoken()).toBe("Session closed · No sessions need you");
  });

  it.each([
    ["session", () => muteSession("back", "hidden", true)],
    ["workspace", () => useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => (w.id === "back" ? { ...w, muted: true } : w)) }))],
  ])("stays silent for a muted %s, when it is muted and when it is answered", async (_what, mute) => {
    await renderBlocked(["back", "hidden"]);
    act(mute);
    expect(spoken()).toBe("");
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "1 needs you" })).toBeInTheDocument();
    act(() => applySessionEvent("back", "hidden", "submitted"));
    expect(spoken()).toBe("");
  });
});
