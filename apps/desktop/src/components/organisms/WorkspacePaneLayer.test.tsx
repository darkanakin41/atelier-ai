import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor, screen } from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";

const mockBuildMultiRootContext = vi.hoisted(() => vi.fn());
vi.mock("@/lib/multiRootContext", () => ({
  buildMultiRootContext: mockBuildMultiRootContext,
  isMultiRoot: (folders?: string[]) => (folders?.length ?? 0) > 1,
}));

const paneTreeApi = vi.hoisted(() => ({ collectLeaves: vi.fn() }));
vi.mock("@/lib/paneTree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paneTree")>();
  paneTreeApi.collectLeaves.mockImplementation(actual.collectLeaves);
  return { ...actual, collectLeaves: paneTreeApi.collectLeaves };
});

// Capture the props handed to PaneTreeView so the renderLeaf closure — the bulk
// of this component's logic — can be invoked directly against leaf fixtures.
const paneTreeProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@/components/organisms/PaneTreeView", () => ({
  PaneTreeView: (props: Record<string, unknown>) => {
    paneTreeProps.current = props;
    return <div data-testid="pane-tree" />;
  },
}));
vi.mock("@/components/SessionPane", () => ({
  SessionPane: () => <div data-testid="session-pane" />,
}));

// DndContext is mocked to capture the onDragEnd prop (its real drag machinery is
// out of scope here) and to render its children so the pane tree still mounts.
const dndProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: (props: Record<string, unknown>) => {
      dndProps.current = props;
      return props.children as ReactElement;
    },
  };
});

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

const mockWorkspacesStore = vi.hoisted(() => ({
  activeId: "ws1",
  addTerminalSession: vi.fn(),
  splitPane: vi.fn(),
  closeSession: vi.fn(),
  focusSession: vi.fn(),
  applySessionEvent: vi.fn(),
  renameSession: vi.fn(),
  applyDerivedTitle: vi.fn(),
  updateLiveCwd: vi.fn(),
  markShellReady: vi.fn(),
  resetSession: vi.fn(),
  flagSession: vi.fn(),
  muteSession: vi.fn(),
  setHandoffNote: vi.fn(),
  markClaudeSessionStarted: vi.fn(),
  markAgentSessionStarted: vi.fn(),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspacesStore) => unknown) => sel(mockWorkspacesStore),
    { getState: () => mockWorkspacesStore },
  ),
}));
vi.mock("@/store/claudeAccounts", () => ({
  useHostProfiles: () => [{ id: "p-1", label: "Socios", configDir: "/home/u/.claude-socios" }],
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { terminalFontSize: number }) => unknown) => sel({ terminalFontSize: 13 }),
}));
import { WorkspacePaneLayer } from "./WorkspacePaneLayer";
import { useSessionStats } from "@/store/sessionStats";

const leaf = {
  id: "l1",
  type: "leaf" as const,
  session: { sessionId: "s1", kind: "agent" as const, status: "idle" as const },
};
const layout = { activeSessionId: "s1", root: leaf };
const ws = {
  id: "ws1",
  type: "workbench" as const,
  name: "WB",
  folder: "/tmp",
  agentId: "claude" as const,
  projectId: "p1",
  createdAt: 1,
  sessionCount: 1,
};

// handleDragEnd/setFullscreenSessionId/launchAgentSession/handleShortcut
// are created once here (module scope) so their references stay stable across
// re-renders in the "memo hit" test below — mirroring how App.tsx passes them
// down (useCallback-wrapped / stable zustand actions).
const baseProps = {
  wsId: "ws1",
  ws,
  layout,
  isActiveWs: true,
  covered: false,
  fullscreenSessionId: undefined,
  setFullscreenSessionId: vi.fn(),
  sensors: [],
  handleDragEnd: vi.fn(),
  launchAgentSession: vi.fn(async () => {}),
  handleShortcut: vi.fn(() => false),
};

type Props = ComponentProps<typeof WorkspacePaneLayer>;

// Renders the layer, then returns the captured renderLeaf so the SessionPane it
// produces (a React element) can be inspected via its props without mounting.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SessionPaneEl = { props: Record<string, any> };
function renderLeafClosure(overrides: Partial<Props> = {}) {
  render(<WorkspacePaneLayer {...baseProps} {...overrides} />);
  return paneTreeProps.current!.renderLeaf as (l: typeof leaf) => SessionPaneEl;
}

beforeEach(() => {
  vi.clearAllMocks();
  paneTreeProps.current = null;
  dndProps.current = null;
  mockBuildMultiRootContext.mockResolvedValue("");
  mockWorkspacesStore.activeId = "ws1";
});

describe("WorkspacePaneLayer", () => {
  it("renders the pane tree for a workbench workspace", () => {
    const { getByTestId } = render(<WorkspacePaneLayer {...baseProps} />);
    expect(getByTestId("pane-tree")).toBeInTheDocument();
  });

  it("takes the keyboard away from a layer that becomes inactive", () => {
    const { rerender, container } = render(<WorkspacePaneLayer {...baseProps} />);
    const button = container.querySelector("button")!;
    button.focus();
    expect(button).toHaveFocus();
    rerender(<WorkspacePaneLayer {...baseProps} isActiveWs={false} />);
    expect(button).not.toHaveFocus();
  });

  it("leaves focus elsewhere alone when a layer becomes inactive", () => {
    const { rerender } = render(<WorkspacePaneLayer {...baseProps} />);
    const outside = document.body.appendChild(document.createElement("button"));
    outside.focus();
    rerender(<WorkspacePaneLayer {...baseProps} isActiveWs={false} />);
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it("exposes the workspace name as an h1", () => {
    const { getByRole } = render(<WorkspacePaneLayer {...baseProps} />);
    expect(getByRole("heading", { level: 1, name: "WB" })).toBeInTheDocument();
  });

  it("renders the session strip and focuses a clicked session", () => {
    render(<WorkspacePaneLayer {...baseProps} />);
    expect(screen.getByTestId("session-strip")).toBeInTheDocument();
    const strip = screen.getByTestId("session-strip");
    const button = screen.getByRole("button", { name: /^#01, Claude/ });
    fireEvent.click(button);
    expect(mockWorkspacesStore.focusSession).toHaveBeenCalledWith("ws1", "s1");
    expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "focused");
    expect(strip).toContainElement(button);
  });

  it("does not recompute collectLeaves on a re-render with referentially unchanged props (React.memo hit)", () => {
    paneTreeApi.collectLeaves.mockClear();
    const { rerender } = render(<WorkspacePaneLayer {...baseProps} />);
    const callsAfterFirstRender = paneTreeApi.collectLeaves.mock.calls.length;
    expect(callsAfterFirstRender).toBeGreaterThan(0);

    rerender(<WorkspacePaneLayer {...baseProps} />);
    expect(paneTreeApi.collectLeaves.mock.calls.length).toBe(callsAfterFirstRender);
  });

  it("recomputes collectLeaves when the layout's root reference changes", () => {
    paneTreeApi.collectLeaves.mockClear();
    const { rerender } = render(<WorkspacePaneLayer {...baseProps} />);
    const callsAfterFirstRender = paneTreeApi.collectLeaves.mock.calls.length;

    const newLayout = { ...layout, root: { ...leaf } };
    rerender(<WorkspacePaneLayer {...baseProps} layout={newLayout} />);
    expect(paneTreeApi.collectLeaves.mock.calls.length).toBeGreaterThan(callsAfterFirstRender);
  });

  describe("renderLeaf", () => {
    it("resolves the agent command and wires core SessionPane props", () => {
      const el = renderLeafClosure()(leaf);
      expect(el.props.command).toBe("pwsh.exe");
      expect(el.props.session).toBe(leaf.session);
      expect(el.props.index).toBe(0);
      expect(el.props.isActive).toBe(true);
    });

    it.each([true, false])("tells its panes whether they are on screen (active: %s)", (isActiveWs) => {
      const el = renderLeafClosure({ isActiveWs })(leaf);
      expect(el.props.visible).toBe(isActiveWs);
      expect(el.props.inActiveWorkspace).toBe(isActiveWs);
    });

    it("does not fetch multi-root context and args are unchanged for a single-folder workspace", async () => {
      const el = renderLeafClosure()(leaf);
      const before = el.props.args[el.props.args.length - 1];
      expect(mockBuildMultiRootContext).not.toHaveBeenCalled();
      // No re-fetch/re-render happens, so re-reading the same closure is stable.
      expect(renderLeafClosure()(leaf).props.args[el.props.args.length - 1]).toBe(before);
    });

    it("threads the fetched multi-root context into the launched agent command once resolved", async () => {
      mockBuildMultiRootContext.mockResolvedValue("## Context from /repo/backend\n\nbackend rules");
      const multiRootWs = { ...ws, folders: ["/repo/backend", "/repo/shared"] };
      render(<WorkspacePaneLayer {...baseProps} ws={multiRootWs} />);

      await waitFor(() => expect(mockBuildMultiRootContext).toHaveBeenCalledWith("/tmp", ["/repo/backend", "/repo/shared"]));

      let el!: SessionPaneEl;
      await waitFor(() => {
        el = (paneTreeProps.current!.renderLeaf as (l: typeof leaf) => SessionPaneEl)(leaf);
        expect(el.props.args[el.props.args.length - 1]).toContain("backend rules");
      });
    });

    describe("onExit", () => {
      it("applies the exited event with its exit code", () => {
        renderLeafClosure()(leaf).props.onExit(0, 5000);
        expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "exited", 0);
      });

      it("passes a non-zero exit code through to the store", () => {
        renderLeafClosure()(leaf).props.onExit(2, 20000);
        expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "exited", 2);
      });

      it("passes an unknown exit code through as undefined and says so in the toast", () => {
        renderLeafClosure()(leaf).props.onExit(undefined, 20000);
        expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "exited", undefined);
        expect(toastMock).toHaveBeenCalledWith(expect.stringContaining("exited (code unknown)"), expect.anything());
      });

      it.each([5000, 20000])("records a failed exit after %i ms but leaves the message to the notifications once another workspace is active", (elapsedMs) => {
        const { onExit } = renderLeafClosure()(leaf).props;
        mockWorkspacesStore.activeId = "ws2";
        onExit(1, elapsedMs);
        expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "exited", 1);
        expect(toastMock).not.toHaveBeenCalled();
        expect(toastMock.error).not.toHaveBeenCalled();
      });

      it("does not toast on a clean (code 0) exit", () => {
        renderLeafClosure()(leaf).props.onExit(0, 5000);
        expect(toastMock).not.toHaveBeenCalled();
        expect(toastMock.error).not.toHaveBeenCalled();
      });

      it("shows a PATH hint when a local agent exits immediately with a non-zero code", () => {
        renderLeafClosure()(leaf).props.onExit(1, 5000);
        expect(toastMock.error).toHaveBeenCalledWith(
          "Claude Code exited immediately",
          expect.objectContaining({ description: expect.stringContaining("PATH") }),
        );
        expect(toastMock).not.toHaveBeenCalled();
      });

      it("points at the terminal instead of guessing a PATH cause when a remote agent exits immediately (#461)", () => {
        const remoteWs = { ...ws, remoteHost: "myserver" };
        renderLeafClosure({ ws: remoteWs })(leaf).props.onExit(1, 5000);
        expect(toastMock.error).toHaveBeenCalledWith(
          "Claude Code exited immediately",
          expect.objectContaining({ description: expect.stringContaining("Check the terminal") }),
        );
        const [, opts] = toastMock.error.mock.calls[0];
        expect(opts.description).not.toContain("PATH");
        expect(toastMock).not.toHaveBeenCalled();
      });

      it("shows a generic toast when a non-zero exit is not an immediate agent crash", () => {
        renderLeafClosure()(leaf).props.onExit(1, 20000);
        expect(toastMock).toHaveBeenCalledWith(
          "#01 exited (code 1)",
          expect.objectContaining({ description: "WB" }),
        );
        expect(toastMock.error).not.toHaveBeenCalled();
      });
    });

    it("splits on request", () => {
      renderLeafClosure()(leaf).props.onSplit("horizontal");
      expect(mockWorkspacesStore.splitPane).toHaveBeenCalledWith("ws1", "s1", "horizontal", "agent");
    });

    it("toggles fullscreen for this session id", () => {
      const setFullscreen = vi.fn();
      renderLeafClosure({ setFullscreenSessionId: setFullscreen })(leaf).props.onToggleFullscreen();
      const updater = setFullscreen.mock.calls[0][0];
      expect(updater("s1")).toBeUndefined();
      expect(updater(undefined)).toBe("s1");
    });

    it("resets the session", () => {
      renderLeafClosure()(leaf).props.onReset();
      expect(mockWorkspacesStore.resetSession).toHaveBeenCalledWith("ws1", "s1");
    });

    it("focuses the session only when the workspace is active", () => {
      renderLeafClosure()(leaf).props.onFocus();
      expect(mockWorkspacesStore.focusSession).toHaveBeenCalledWith("ws1", "s1");
      expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "focused");

      mockWorkspacesStore.focusSession.mockClear();
      renderLeafClosure({ isActiveWs: false })(leaf).props.onFocus();
      expect(mockWorkspacesStore.focusSession).not.toHaveBeenCalled();
    });

    it("clears fullscreen and closes the session on close", () => {
      const setFullscreen = vi.fn();
      renderLeafClosure({ setFullscreenSessionId: setFullscreen })(leaf).props.onClose();
      expect(setFullscreen).toHaveBeenCalled();
      expect(mockWorkspacesStore.closeSession).toHaveBeenCalledWith("ws1", "s1");
    });

    it("drops the closed session's cached stats (#529)", () => {
      useSessionStats.setState({ byId: { "cs-close": null, other: null } });
      const withClaude = { ...leaf, session: { ...leaf.session, claudeSessionId: "cs-close" } };
      renderLeafClosure()(withClaude).props.onClose();
      expect(Object.keys(useSessionStats.getState().byId)).toEqual(["other"]);
    });

    it("forwards session events", () => {
      renderLeafClosure()(leaf).props.onEvent("working");
      expect(mockWorkspacesStore.applySessionEvent).toHaveBeenCalledWith("ws1", "s1", "working");
    });

    it("renames, flags, and sets the handoff note on the session", () => {
      const el = renderLeafClosure()(leaf);
      el.props.onRename("New name");
      expect(mockWorkspacesStore.renameSession).toHaveBeenCalledWith("ws1", "s1", "New name");
      el.props.onFlag(true);
      expect(mockWorkspacesStore.flagSession).toHaveBeenCalledWith("ws1", "s1", true);
      el.props.onMute(true);
      expect(mockWorkspacesStore.muteSession).toHaveBeenCalledWith("ws1", "s1", true);
      el.props.onSetHandoffNote("check the flaky test");
      expect(mockWorkspacesStore.setHandoffNote).toHaveBeenCalledWith("ws1", "s1", "check the flaky test");
    });

    describe("onTitleDetected", () => {
      it("applies a derived title for an unnamed agent session", () => {
        const el = renderLeafClosure()(leaf);
        el.props.onTitleDetected("Fix the login bug");
        expect(mockWorkspacesStore.applyDerivedTitle).toHaveBeenCalledWith("ws1", "s1", "Fix the login bug");
      });

      it("skips applying a title that derives to nothing", () => {
        renderLeafClosure()(leaf).props.onTitleDetected("   ");
        expect(mockWorkspacesStore.applyDerivedTitle).not.toHaveBeenCalled();
      });

      it("is undefined for an already-named agent session", () => {
        const named = { ...leaf, session: { ...leaf.session, name: "Named" } };
        expect(renderLeafClosure()(named).props.onTitleDetected).toBeUndefined();
      });
    });

    it("updates the live cwd", () => {
      renderLeafClosure()(leaf).props.onCwdChange("/new/cwd");
      expect(mockWorkspacesStore.updateLiveCwd).toHaveBeenCalledWith("ws1", "s1", "/new/cwd");
    });

    describe("Claude account", () => {
      const withAccount = (accountId: string) => ({ ...leaf, session: { ...leaf.session, launchOptions: { accountId } } });

      it("launches a Claude pane with its account's CLAUDE_CONFIG_DIR", () => {
        const el = renderLeafClosure()(withAccount("p-1"));
        expect(el.props.claudeConfigDir).toBe("/home/u/.claude-socios");
        expect(el.props.env).toEqual({ CLAUDE_CONFIG_DIR: "/home/u/.claude-socios" });
      });

      it("launches on the host default for no account, the explicit default, or a removed account", () => {
        for (const l of [leaf, withAccount(""), withAccount("gone")]) {
          const el = renderLeafClosure()(l);
          expect(el.props.claudeConfigDir).toBeUndefined();
          expect(el.props.env).toBeUndefined();
        }
      });

      it("never sets it for another agent, whose CLI would ignore it", () => {
        const el = renderLeafClosure({ ws: { ...ws, agentId: "opencode" } })(withAccount("p-1"));
        expect(el.props.claudeConfigDir).toBeUndefined();
      });

      it("hands every pane on one account the same env object", () => {
        const renderLeaf = renderLeafClosure();
        expect(renderLeaf(withAccount("p-1")).props.env).toBe(renderLeaf(withAccount("p-1")).props.env);
      });
    });

    it("marks the shell ready", () => {      renderLeafClosure()(leaf).props.onShellReady();
      expect(mockWorkspacesStore.markShellReady).toHaveBeenCalledWith("ws1", "s1");
    });

    describe("onFirstSubmit", () => {
      it("is undefined when there is no pending Claude session to start", () => {
        expect(renderLeafClosure()(leaf).props.onFirstSubmit).toBeUndefined();
      });

      it("marks the Claude session started on first submit", () => {
        const pending = { ...leaf, session: { ...leaf.session, claudeSessionId: "uuid" } };
        renderLeafClosure()(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markClaudeSessionStarted).toHaveBeenCalledWith("ws1", "s1");
      });

      it("marks the agent session started on first submit for a discover-mode agent (Pi)", () => {
        const pending = {
          ...leaf,
          session: { ...leaf.session, claudeSessionId: undefined, agentSessionStarted: false },
        };
        renderLeafClosure({ ws: { ...ws, agentId: "pi" } })(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markAgentSessionStarted).toHaveBeenCalledWith("ws1", "s1");
      });

      it("does not call markAgentSessionStarted for an agent without discoverSessionFlag (Claude)", () => {
        const pending = { ...leaf, session: { ...leaf.session, claudeSessionId: "uuid" } };
        renderLeafClosure()(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markAgentSessionStarted).not.toHaveBeenCalled();
      });

      it("does not call markAgentSessionStarted once it is already true", () => {
        const pending = {
          ...leaf,
          session: { ...leaf.session, claudeSessionId: undefined, agentSessionStarted: true },
        };
        const onFirstSubmit = renderLeafClosure({ ws: { ...ws, agentId: "pi" } })(pending).props.onFirstSubmit;
        // agentSessionStarted already true AND no claudeSessionId pending — nothing left to mark.
        expect(onFirstSubmit).toBeUndefined();
      });

      it("marks both the Claude session and the agent session on first submit when both apply", () => {
        const pending = {
          ...leaf,
          session: { ...leaf.session, claudeSessionId: "uuid", agentSessionStarted: false },
        };
        renderLeafClosure({ ws: { ...ws, agentId: "pi" } })(pending).props.onFirstSubmit();
        expect(mockWorkspacesStore.markClaudeSessionStarted).toHaveBeenCalledWith("ws1", "s1");
        expect(mockWorkspacesStore.markAgentSessionStarted).toHaveBeenCalledWith("ws1", "s1");
      });
    });

    describe("onShortcut", () => {
      it("delegates to handleShortcut when the workspace is active", () => {
        const evt = {} as KeyboardEvent;
        renderLeafClosure()(leaf).props.onShortcut(evt);
        expect(baseProps.handleShortcut).toHaveBeenCalledWith(evt);
      });

      it("is a no-op for an inactive workspace", () => {
        const el = renderLeafClosure({ isActiveWs: false })(leaf);
        expect(el.props.onShortcut({})).toBe(false);
        expect(baseProps.handleShortcut).not.toHaveBeenCalled();
      });
    });
  });

  describe("empty state", () => {
    const empty = { activeSessionId: "", root: null };

    it("shows a ready-to-start message naming the workspace's folder", () => {
      const { getByText } = render(<WorkspacePaneLayer {...baseProps} layout={empty} />);
      expect(getByText("Ready. Start Claude Code in tmp.")).toBeInTheDocument();
    });

    it("names the workspace's own agent rather than always Claude Code", () => {
      const { getByText } = render(
        <WorkspacePaneLayer {...baseProps} ws={{ ...baseProps.ws, agentId: "opencode" }} layout={empty} />,
      );
      expect(getByText("Ready. Start OpenCode in tmp.")).toBeInTheDocument();
    });

    it("launches an agent or terminal session from the empty-state buttons when launchable", () => {
      const { getByText } = render(<WorkspacePaneLayer {...baseProps} layout={empty} />);
      fireEvent.click(getByText("Start agent"));
      expect(baseProps.launchAgentSession).toHaveBeenCalledWith("ws1");
      fireEvent.click(getByText("New terminal"));
      expect(mockWorkspacesStore.addTerminalSession).toHaveBeenCalledWith("ws1");
    });

  });

  describe("fullscreen resolution", () => {
    const leafA = { id: "a", type: "leaf" as const, session: { sessionId: "s1", kind: "agent" as const, status: "idle" as const } };
    const leafB = { id: "b", type: "leaf" as const, session: { sessionId: "s2", kind: "agent" as const, status: "idle" as const } };
    const splitLayout = {
      activeSessionId: "s1",
      root: { id: "root", type: "split" as const, direction: "horizontal" as const, children: [leafA, leafB], sizes: [0.5, 0.5] },
    };

    it("honors a fullscreen id that matches a leaf in the tree", () => {
      const renderLeafFn = renderLeafClosure({ layout: splitLayout, fullscreenSessionId: "s1" });
      expect(paneTreeProps.current!.fullscreenId).toBe("s1");

      const matched = renderLeafFn(leafA).props;
      expect(matched.isFullscreen).toBe(true);
      expect(matched.hidden).toBe(false);

      const other = renderLeafFn(leafB).props;
      expect(other.isFullscreen).toBe(false);
      expect(other.hidden).toBe(true);
    });

    it("falls through to undefined when the fullscreen id matches no leaf", () => {
      const renderLeafFn = renderLeafClosure({ layout: splitLayout, fullscreenSessionId: "ghost" });
      expect(paneTreeProps.current!.fullscreenId).toBeUndefined();
      const pane = renderLeafFn(leafA).props;
      expect(pane.isFullscreen).toBe(false);
      expect(pane.hidden).toBe(false);
    });
  });

  describe("drag-end wiring", () => {
    it("uses handleDragEnd when the workspace is active", () => {
      render(<WorkspacePaneLayer {...baseProps} />);
      (dndProps.current!.onDragEnd as (e: unknown) => void)({});
      expect(baseProps.handleDragEnd).toHaveBeenCalled();
    });

    it("wires a no-op so handleDragEnd never fires for an inactive workspace", () => {
      render(<WorkspacePaneLayer {...baseProps} isActiveWs={false} />);
      (dndProps.current!.onDragEnd as (e: unknown) => void)({});
      expect(baseProps.handleDragEnd).not.toHaveBeenCalled();
    });
  });
});
