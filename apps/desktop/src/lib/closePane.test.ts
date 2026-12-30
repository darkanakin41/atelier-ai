import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
import type { Workspace } from "@/store/workspaces";

type ToastOptions = { id: string; description: string; action: { label: string; onClick: () => void } };
const toast = vi.hoisted(() => Object.assign(vi.fn<(title: string, options: ToastOptions) => void>(), { dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn().mockResolvedValue(undefined);
    save = vi.fn().mockResolvedValue(undefined);
  },
}));
const sessionStats = vi.hoisted(() => ({ readSessionStats: vi.fn(), forgetSessionStats: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/sessionStats", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sessionStats")>()),
  ...sessionStats,
}));
const focus = vi.hoisted(() => ({ focusActivePane: vi.fn(), focusPaneOnceUncovered: vi.fn() }));
vi.mock("@/lib/paneFocusRegistry", () => focus);

const { closePane, reopenPane, reopenLastClosedPane } = await import("./closePane");
const { collectFinishedSessions } = await import("./finishedSessions");
const { agentFolders } = await import("./sharedChanges");
const { useAnnouncer } = await import("@/store/announcer");
const { useClaudeAccounts } = await import("@/store/claudeAccounts");
const { useClosedPanes } = await import("@/store/closedPanes");
const { useSessionStats } = await import("@/store/sessionStats");
const { useWorkspaces } = await import("@/store/workspaces");

const workspace = { id: "ws1", type: "workbench", name: "storefront", folder: "/p", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 1 } as Workspace;
const layout = () => useWorkspaces.getState().layouts.ws1;

function open(session: Partial<Session>, ws: Partial<Workspace> = {}) {
  const leaf = makeLeaf({ sessionId: "s1", kind: "agent", status: "idle", claudeSessionId: "c1", ...session });
  useWorkspaces.setState({
    workspaces: [{ ...workspace, ...ws }],
    activeId: "ws1",
    restorable: {},
    layouts: {
      ws1: {
        root: { id: "split", type: "split", direction: "horizontal", sizes: [0.5, 0.5], children: [leaf, makeLeaf({ sessionId: "s2", kind: "terminal", status: "idle" })] },
        activeSessionId: "s1",
      },
    },
  });
}

async function close(sessionId = "s1") {
  closePane("ws1", sessionId);
  await vi.runAllTimersAsync();
}

async function reopened(): Promise<Session> {
  await reopenPane("s1");
  await vi.runAllTimersAsync();
  const root = layout().root;
  if (root?.type !== "split" || root.children[0].type !== "leaf") throw new Error("not reopened in its place");
  return root.children[0].session;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useClosedPanes.setState({ panes: [] });
  sessionStats.readSessionStats.mockResolvedValue({ kind: "missing" });
});
afterEach(() => vi.useRealTimers());

it("takes a finished agent off the review list, and its folder off the shared file checks, until it is reopened", async () => {
  open({ finishedAt: 42, scrollbackId: "sb1" });
  const listed = () => {
    const { workspaces, layouts, restorable } = useWorkspaces.getState();
    return [collectFinishedSessions({ workspaces, layouts, restorable, projectNameById: new Map(), activeRoots: {} }).length, agentFolders(workspaces, layouts).length];
  };
  expect(listed()).toEqual([1, 1]);
  await close();
  expect(listed()).toEqual([0, 0]);
  await reopened();
  expect(listed()).toEqual([1, 1]);
});

describe("closePane", () => {
  const KEPT = "Its conversation is kept.";
  const NEW = "Reopen starts a new conversation.";
  const STOPPED = "Its current turn was stopped.";
  it.each<[string, Partial<Session>, string]>([
    ["an idle Claude session", { claudeSessionStarted: true }, KEPT],
    ["a finished Claude session", { claudeSessionStarted: true, status: "done" }, KEPT],
    ["a working Claude session", { claudeSessionStarted: true, status: "working" }, `${KEPT} ${STOPPED}`],
    ["a blocked Claude session", { claudeSessionStarted: true, status: "blocked" }, `${KEPT} ${STOPPED}`],
    ["a Claude session that never started", {}, NEW],
    ["an OpenCode session", { agentId: "opencode" }, KEPT],
    ["a Codex session", { agentId: "codex" }, NEW],
    ["a Pi session", { agentId: "pi" }, KEPT],
    ["an older Pi session, whose conversation cannot be told from others in the folder", { agentId: "pi", agentSessionStarted: true }, NEW],
    ["a terminal", { kind: "terminal", claudeSessionId: undefined }, "Its output is kept. Reopen starts a new shell."],
  ])("says what is kept of %s", async (_name, session, description) => {
    open({ name: "api tests", ...session });
    await close();
    expect(toast).toHaveBeenCalledExactlyOnceWith("Closed api tests", expect.objectContaining({ description }));
    expect(toast.mock.calls[0][1].action.label).toMatch(/^Reopen.*Z/);
  });

  it("shows one toast at a time and announces nothing on top of it", async () => {
    const announce = vi.spyOn(useAnnouncer.getState(), "announce");
    open({ claudeSessionStarted: true });
    await close();
    await close("s2");
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(toast.mock.calls[0][1].id);
    expect(announce).not.toHaveBeenCalled();
  });

  it("shows no toast for a pane that another close followed at once", async () => {
    open({ claudeSessionStarted: true });
    closePane("ws1", "s1");
    await close("s2");
    expect(toast).toHaveBeenCalledOnce();
    expect(toast.mock.calls[0][0]).toBe("Closed SHELL");
  });

  it("announces the close of a pane that cannot be reopened", async () => {
    const announce = vi.spyOn(useAnnouncer.getState(), "announce");
    open({ kind: "log" });
    await close();
    expect(announce).toHaveBeenCalledExactlyOnceWith("Session closed");
    expect(toast).not.toHaveBeenCalled();
  });

  it("forgets the session's stats and focuses the pane that becomes active", async () => {
    useSessionStats.setState({ byId: { c1: null, other: null } });
    open({ claudeSessionStarted: true });
    await close();
    expect(Object.keys(useSessionStats.getState().byId)).toEqual(["other"]);
    expect(focus.focusActivePane).toHaveBeenCalledExactlyOnceWith("s2");
  });
});

describe("reopenPane", () => {
  it("resumes a started Claude session, focuses it and drops its toast", async () => {
    open({ claudeSessionStarted: true });
    await close();
    const session = await reopened();
    expect(session).toMatchObject({ claudeSessionId: "c1", claudeSessionStarted: true });
    expect(focus.focusPaneOnceUncovered).toHaveBeenCalledExactlyOnceWith(session.sessionId);
    expect(toast.dismiss).toHaveBeenCalledWith(toast.mock.calls[0][1].id);
  });

  it("starts a Claude session that never started under the same id", async () => {
    open({});
    await close();
    const session = await reopened();
    expect(session.claudeSessionId).toBe("c1");
    expect(session.claudeSessionStarted).toBeUndefined();
  });

  it("resumes a Claude session closed during its first turn, looked up on its machine and account", async () => {
    sessionStats.readSessionStats.mockResolvedValue({ kind: "fresh", version: "1", stats: { lastPromptAt: "2026-01-01T10:00:00Z" } });
    useClaudeAccounts.setState({ profiles: { buildbox: [{ id: "a1", label: "Work", configDir: "/home/u/.claude-work" }] } });
    open({ status: "working", launchOptions: { accountId: "a1" } }, { remoteHost: "buildbox" });
    await close();
    expect(toast.mock.calls[0][1].description).toBe("Its conversation is kept. Its current turn was stopped.");
    expect(sessionStats.readSessionStats).toHaveBeenCalledWith("c1", "buildbox", undefined, "/home/u/.claude-work");
    expect(await reopened()).toMatchObject({ claudeSessionId: "c1", claudeSessionStarted: true });
  });

  it.each([
    ["cannot be read", () => Promise.reject(new Error("offline"))],
    ["holds no prompt", () => Promise.resolve({ kind: "fresh", version: "1", stats: {} })],
  ])("starts under a new id when the transcript %s", async (_name, read) => {
    sessionStats.readSessionStats.mockImplementation(read);
    open({});
    await close();
    const session = await reopened();
    expect(session.claudeSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.claudeSessionStarted).toBeUndefined();
  });

  it("does not resume an older Pi session", async () => {
    open({ agentId: "pi", agentSessionStarted: true });
    await close();
    expect((await reopened()).agentSessionStarted).toBeUndefined();
  });

  it("reopens a pane once, however often it is asked", async () => {
    open({ claudeSessionStarted: true });
    await close();
    const { onClick } = toast.mock.calls[0][1].action;
    onClick();
    onClick();
    expect(reopenLastClosedPane()).toBe(false);
    await vi.runAllTimersAsync();
    expect(useWorkspaces.getState().workspaces[0].sessionCount).toBe(2);
  });

  it("reopens the pane closed before that one with each call", async () => {
    open({ claudeSessionStarted: true });
    await close();
    await close("s2");
    expect(layout().root).toBeNull();
    expect(reopenLastClosedPane()).toBe(true);
    await vi.runAllTimersAsync();
    expect(layout().root).toMatchObject({ session: { kind: "terminal" } });
    expect(reopenLastClosedPane()).toBe(true);
    await vi.runAllTimersAsync();
    expect(layout().root).toMatchObject({ children: [{ session: { kind: "agent" } }, { session: { kind: "terminal" } }] });
    expect(reopenLastClosedPane()).toBe(false);
  });

  it("deletes the saved output when the workspace was deleted meanwhile", async () => {
    open({ scrollbackId: "sb1" });
    await close();
    const pending = reopenPane("s1");
    useWorkspaces.getState().remove("ws1");
    await pending;
    expect(invoke).toHaveBeenCalledWith("scrollback_clear", { id: "sb1" });
  });
});
