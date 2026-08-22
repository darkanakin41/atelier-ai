import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTraySync, summarizeAttentionSessions } from "@/lib/useTraySync";
import type { Workspace } from "@/store/workspaces";
import type { WorkspaceLayout, Session } from "@/lib/workspaceTypes";

const tauriApi = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(undefined), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriApi.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriApi.listen }));

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    ...overrides,
  } as Workspace;
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: "s-1", kind: "agent", status: "blocked", ...overrides };
}

function layoutWith(...sessions: Session[]): WorkspaceLayout {
  if (sessions.length === 1) {
    return { root: { id: "leaf-1", type: "leaf", session: sessions[0] }, activeSessionId: sessions[0].sessionId };
  }
  return {
    root: {
      id: "split-1",
      type: "split",
      direction: "horizontal",
      children: sessions.map((session, i) => ({ id: `leaf-${i}`, type: "leaf" as const, session })),
      sizes: sessions.map(() => 1 / sessions.length),
    },
    activeSessionId: sessions[0].sessionId,
  };
}

describe("summarizeAttentionSessions", () => {
  it("returns an empty array when nothing needs attention", () => {
    const ws = makeWs();
    expect(summarizeAttentionSessions([ws], { "ws-1": { root: null, activeSessionId: "" } })).toEqual([]);
  });

  it("labels a blocked session with its workspace and session name", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const session = makeSession({ sessionId: "s-1", name: "Fix flaky test", status: "blocked" });
    const layouts = { "ws-1": layoutWith(session) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([
      { workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — Fix flaky test" },
    ]);
  });

  it("includes unread sessions alongside blocked ones", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const blocked = makeSession({ sessionId: "s-1", name: "Blocked one", status: "blocked" });
    const unread = makeSession({ sessionId: "s-2", name: "Finished one", status: "done", unread: true });
    const layouts = { "ws-1": layoutWith(blocked, unread) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([
      { workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — Blocked one" },
      { workspaceId: "ws-1", sessionId: "s-2", label: "Atelier — Finished one" },
    ]);
  });

  it("does not double-count a session that is both blocked and unread", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const session = makeSession({ sessionId: "s-1", name: "Both", status: "blocked", unread: true });
    const layouts = { "ws-1": layoutWith(session) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([
      { workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — Both" },
    ]);
  });

  it("ignores unread sessions that are not blocked and not marked unread", () => {
    const ws = makeWs({ id: "ws-1" });
    const session = makeSession({ sessionId: "s-1", status: "idle" });
    const layouts = { "ws-1": layoutWith(session) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([]);
  });

  it("falls back to a generic workspace label when the workspace name is empty", () => {
    const ws = makeWs({ id: "ws-1", name: "" });
    const session = makeSession({ sessionId: "s-1", name: "Fix flaky test" });
    const layouts = { "ws-1": layoutWith(session) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([
      { workspaceId: "ws-1", sessionId: "s-1", label: "Workspace — Fix flaky test" },
    ]);
  });

  it("falls back to a kind-based label when the session has no name", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const session = makeSession({ sessionId: "s-1", kind: "terminal", name: undefined });
    const layouts = { "ws-1": layoutWith(session) };

    expect(summarizeAttentionSessions([ws], layouts)).toEqual([
      { workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — SHELL" },
    ]);
  });
});

describe("useTraySync", () => {
  beforeEach(() => {
    tauriApi.invoke.mockClear();
    tauriApi.listen.mockReset();
    tauriApi.listen.mockResolvedValue(vi.fn());
  });

  it("invokes update_tray_attention_state with the current attention summaries", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const session = makeSession({ sessionId: "s-1", name: "Fix flaky test" });
    const layouts = { "ws-1": layoutWith(session) };

    renderHook(() => useTraySync([ws], layouts, vi.fn()));

    expect(tauriApi.invoke).toHaveBeenCalledWith("update_tray_attention_state", {
      sessions: [{ workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — Fix flaky test" }],
    });
  });

  it("re-invokes when the summary content actually changes", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const layouts1: Record<string, WorkspaceLayout> = { "ws-1": { root: null, activeSessionId: "" } };
    const { rerender } = renderHook(({ layouts }) => useTraySync([ws], layouts, vi.fn()), {
      initialProps: { layouts: layouts1 },
    });
    expect(tauriApi.invoke).toHaveBeenCalledTimes(1);

    const session = makeSession({ sessionId: "s-1" });
    const layouts2 = { "ws-1": layoutWith(session) };
    rerender({ layouts: layouts2 });

    expect(tauriApi.invoke).toHaveBeenCalledTimes(2);
    expect(tauriApi.invoke).toHaveBeenLastCalledWith("update_tray_attention_state", {
      sessions: [{ workspaceId: "ws-1", sessionId: "s-1", label: "Atelier — #01" }],
    });
  });

  it("skips the invoke when a layouts identity change doesn't alter the summary", () => {
    const ws = makeWs({ id: "ws-1", name: "Atelier" });
    const session = makeSession({ sessionId: "s-1" });
    const layouts1 = { "ws-1": layoutWith(session) };
    const { rerender } = renderHook(({ layouts }) => useTraySync([ws], layouts, vi.fn()), {
      initialProps: { layouts: layouts1 },
    });
    expect(tauriApi.invoke).toHaveBeenCalledTimes(1);

    // A new object identity (as a pane-drag resize would produce) with the
    // same blocked/unread sessions inside.
    const layouts2 = { "ws-1": layoutWith({ ...session }) };
    rerender({ layouts: layouts2 });

    expect(tauriApi.invoke).toHaveBeenCalledTimes(1);
  });

  it("dispatches tray://focus-session events to jumpToSession", async () => {
    let handler: ((event: { payload: { workspaceId: string; sessionId: string } }) => void) | undefined;
    tauriApi.listen.mockImplementation((_name: string, cb: typeof handler) => {
      handler = cb;
      return Promise.resolve(vi.fn());
    });
    const jumpToSession = vi.fn();

    renderHook(() => useTraySync([], {}, jumpToSession));
    await Promise.resolve();

    handler?.({ payload: { workspaceId: "ws-1", sessionId: "s-1" } });

    expect(jumpToSession).toHaveBeenCalledWith("ws-1", "s-1");
  });

  it("invokes unlisten immediately when cleanup runs before listen() resolves", async () => {
    const unlisten = vi.fn();
    let resolveListen!: (fn: () => void) => void;
    tauriApi.listen.mockReturnValue(new Promise<() => void>((resolve) => { resolveListen = resolve; }));

    const { unmount } = renderHook(() => useTraySync([], {}, vi.fn()));

    unmount();
    resolveListen(unlisten);
    await Promise.resolve();

    expect(unlisten).toHaveBeenCalledOnce();
  });
});
