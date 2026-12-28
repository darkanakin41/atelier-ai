import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { toast } from "sonner";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { useSettings } from "@/store/settings";
import type { NotificationSettings } from "./notifications";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

vi.mock("sonner", () => ({ toast: vi.fn() }));
const mockJumpAndFocusSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/jumpAndFocusSession", () => ({ jumpAndFocusSession: mockJumpAndFocusSession }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => "granted"),
  sendNotification: vi.fn(),
}));

let focusHandler: ((focused: boolean) => void) | undefined;
vi.mock("@/lib/useWindowFocusChanged", () => ({
  useWindowFocusChanged: vi.fn((handler: (focused: boolean) => void) => {
    focusHandler = handler;
  }),
}));

const mockUnsub = vi.fn();
let subscribeListener: ((layouts: any, prevLayouts: any) => void) | undefined;
let mockState: any;
// Mirrors the real store's separately-tracked windowFocused field — not part
// of the test-provided `state` object, since the hook now writes to it via
// setWindowFocused (the focus handler) and reads it back via getState()
// (the transition handler), the same two-writer/one-source-of-truth shape
// as the real useWorkspaces store (#405).
let mockWindowFocused = true;

function fireTransition(state: any, prev: any) {
  mockState = state;
  subscribeListener!(state.layouts, prev.layouts);
}
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: {
    subscribe: vi.fn((_selector: (state: any) => any, listener: (layouts: any, prevLayouts: any) => void) => {
      subscribeListener = listener;
      return mockUnsub;
    }),
    getState: vi.fn(() => ({
      ...mockState,
      windowFocused: mockWindowFocused,
      setWindowFocused: (focused: boolean) => { mockWindowFocused = focused; },
    })),
  },
}));

vi.mock("@/store/settings", () => ({
  useSettings: { getState: vi.fn() },
}));

const mockPush = vi.fn();
const mockMarkSessionRead = vi.fn();
vi.mock("@/store/notifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/notifications")>();
  return {
    ...actual,
    useNotifications: { getState: () => ({ push: mockPush, markSessionRead: mockMarkSessionRead }) },
  };
});

const { mockAnnounce } = vi.hoisted(() => ({ mockAnnounce: vi.fn() }));
vi.mock("@/store/announcer", () => ({
  useAnnouncer: { getState: () => ({ announce: mockAnnounce }) },
}));

const { mockCheckAfterTurn } = vi.hoisted(() => ({ mockCheckAfterTurn: vi.fn() }));
vi.mock("@/lib/checkRuns", () => ({ checkAfterTurn: mockCheckAfterTurn }));

import { useNotificationWatcher } from "./useNotificationWatcher";

const FULL_SETTINGS: NotificationSettings = {
  enabled: true,
  onBlocked: true,
  onDone: true,
  onExited: true,
  toast: true,
  system: true,
  systemOnlyWhenUnfocused: true,
  sound: false,
};

function setSettings(overrides: Partial<NotificationSettings>) {
  (useSettings.getState as any).mockReturnValue({
    notifications: { ...FULL_SETTINGS, ...overrides },
  });
}

// A session going working -> blocked in workspace "w2" (non-active; active is "w1").
function makeTransition() {
  const prev = {
    layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "working", name: "agent" } as unknown as Session), activeSessionId: "s1" } },
  };
  const state = {
    activeId: "w1",
    layouts: {
      w1: { root: makeLeaf({ sessionId: "focused-in-w1", status: "working" } as unknown as Session), activeSessionId: "focused-in-w1" },
      w2: { root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent" } as unknown as Session), activeSessionId: "s1" },
    },
    workspaces: [{ id: "w2", name: "Workspace 2" }] as { id: string; name: string; muted?: boolean }[],
  };
  return { state, prev };
}

// A workspace with two panes (s1 focused, s2 not) where s2 flips to blocked
// while the window is focused — the user is looking at s1, not s2.
function makeSameWorkspaceOtherPaneTransition() {
  const root = (status: string) => ({
    id: "split",
    type: "split" as const,
    direction: "horizontal" as const,
    children: [
      makeLeaf({ sessionId: "s1", status: "working" } as unknown as Session),
      makeLeaf({ sessionId: "s2", status } as unknown as Session),
    ],
    sizes: [0.5, 0.5],
  });
  const prev = { layouts: { w1: { root: root("working"), activeSessionId: "s1" } } };
  const state = {
    activeId: "w1",
    layouts: { w1: { root: root("blocked"), activeSessionId: "s1" } },
    workspaces: [{ id: "w1", name: "Workspace 1" }],
  };
  return { state, prev };
}

beforeEach(() => {
  vi.clearAllMocks();
  focusHandler = undefined;
  subscribeListener = undefined;
  mockWindowFocused = true;
  setSettings({});
});

describe("useNotificationWatcher", () => {
  it("focused transition fires a toast (and not a system notification)", async () => {
    renderHook(() => useNotificationWatcher());
    expect(subscribeListener).toBeDefined();

    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Workspace 2", expect.objectContaining({ description: "agent — Needs you" }));
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("gives the toast a Jump to action that focuses the transitioned session", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    const options = vi.mocked(toast).mock.calls[0][1] as { action: { label: string; onClick: () => void } };
    expect(options.action.label).toBe("Jump to");
    options.action.onClick();
    expect(mockJumpAndFocusSession).toHaveBeenCalledWith("w2", "s1");
  });

  it("unfocused transition fires a system notification and no toast", async () => {
    renderHook(() => useNotificationWatcher());
    expect(focusHandler).toBeDefined();
    focusHandler!(false);

    const { state, prev } = makeTransition();
    fireTransition(state, prev);
    // systemNotify awaits the permission check before sendNotification
    await Promise.resolve();
    await Promise.resolve();

    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("does nothing when notifications are disabled", () => {
    setSettings({ enabled: false });
    renderHook(() => useNotificationWatcher());

    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("leaves a toasted transition to the toast's own live region, so it is spoken once", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(toast).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("still announces a transition even when toast/system/sound notifications are all disabled (WCAG 4.1.3 — ungated by shouldNotify)", () => {
    setSettings({ enabled: false });
    renderHook(() => useNotificationWatcher());

    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(toast).not.toHaveBeenCalled();
    expect(mockAnnounce).toHaveBeenCalledWith("Workspace 2: agent — Needs you");
  });

  it("does not announce a transition on a muted workspace", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: true }];
    fireTransition(state, prev);

    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("combines multiple transitions landing in the same store update into a single announcement", () => {
    setSettings({ toast: false });
    renderHook(() => useNotificationWatcher());
    const root = (status: string) => ({
      id: "split",
      type: "split" as const,
      direction: "horizontal" as const,
      children: [
        makeLeaf({ sessionId: "s1", status, name: "first" } as unknown as Session),
        makeLeaf({ sessionId: "s2", status, name: "second" } as unknown as Session),
      ],
      sizes: [0.5, 0.5],
    });
    // Focus a session that isn't transitioning so both s1 and s2 fire.
    const prev = { layouts: { w1: { root: root("working"), activeSessionId: "other" } } };
    const state = {
      activeId: "w1",
      layouts: { w1: { root: root("blocked"), activeSessionId: "other" } },
      workspaces: [{ id: "w1", name: "Workspace 1" }],
    };
    fireTransition(state, prev);

    // One announce call for the whole batch, not one per transition — a
    // per-transition call would have React commit only the last, dropping
    // the first one from the live region.
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith(
      "Workspace 1: first — Needs you · Workspace 1: second — Needs you",
    );
  });

  describe("an exit in the active workspace", () => {
    const exit = (exitCode: number | undefined, activeId = "w1") => {
      setSettings({ enabled: false });
      renderHook(() => useNotificationWatcher());
      const layouts = (session: Partial<Session>) => ({
        w1: { root: makeLeaf({ sessionId: "s1", name: "agent", ...session } as unknown as Session), activeSessionId: "s1" },
      });
      fireTransition(
        { activeId, layouts: layouts({ status: "exited", exitCode }), workspaces: [{ id: "w1", name: "Workspace 1" }] },
        { layouts: layouts({ status: "working" }) },
      );
    };

    it.each([1, undefined])("leaves a failed one (code %s) to the pane's own toast, so it is spoken once", (code) => {
      exit(code);
      expect(mockAnnounce).not.toHaveBeenCalled();
    });

    it("announces a clean one, which the pane does not toast", () => {
      exit(0);
      expect(mockAnnounce).toHaveBeenCalledWith("Workspace 1: agent — Exited");
    });

    it("announces a failed one in another workspace, whose pane does not toast", () => {
      exit(1, "w2");
      expect(mockAnnounce).toHaveBeenCalledWith("Workspace 1: agent — Exited");
    });
  });

  it("unsubscribes from the store on unmount", () => {
    const { unmount } = renderHook(() => useNotificationWatcher());
    expect(mockUnsub).not.toHaveBeenCalled();
    unmount();
    expect(mockUnsub).toHaveBeenCalledTimes(1);
  });

  it("pushes a notification-center event for every trigger transition", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "blocked",
        workspaceId: "w2",
        paneId: "s1",
        message: "Workspace 2 — agent — Needs you",
      }),
    );
  });

  it("does nothing for a transition on a muted workspace", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: true }];
    fireTransition(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("stays fully silent on a muted workspace even when sound is enabled", () => {
    setSettings({ sound: true });
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: true }];
    fireTransition(state, prev);

    // The mute `continue` fires before shouldNotify (which gates sound) is
    // ever computed, so no log/toast/system dispatch happens regardless of the
    // sound setting.
    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("still notifies an unmuted workspace (regression guard)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: false }];
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a transition on a muted session", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: true } as unknown as Session),
      activeSessionId: "s1",
    };
    fireTransition(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("stays fully silent on a muted session even when sound is enabled", () => {
    setSettings({ sound: true });
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: true } as unknown as Session),
      activeSessionId: "s1",
    };
    fireTransition(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("does nothing for a muted session inside a muted workspace (both gates)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.workspaces = [{ id: "w2", name: "Workspace 2", muted: true }];
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: true } as unknown as Session),
      activeSessionId: "s1",
    };
    fireTransition(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("still notifies an unmuted session (regression guard)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    state.layouts.w2 = {
      root: makeLeaf({ sessionId: "s1", status: "blocked", name: "agent", muted: false } as unknown as Session),
      activeSessionId: "s1",
    };
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("mutes only the muted sibling when two sessions transition in the same call", () => {
    renderHook(() => useNotificationWatcher());
    const root = (status: string) => ({
      id: "split",
      type: "split" as const,
      direction: "horizontal" as const,
      children: [
        makeLeaf({ sessionId: "s1", status, name: "loud", muted: false } as unknown as Session),
        makeLeaf({ sessionId: "s2", status, name: "quiet", muted: true } as unknown as Session),
      ],
      sizes: [0.5, 0.5],
    });
    // Focus a session that isn't transitioning so the mute gate — not
    // focus-suppression — is what silences the muted sibling.
    const prev = { layouts: { w1: { root: root("working"), activeSessionId: "other" } } };
    const state = {
      activeId: "w1",
      layouts: { w1: { root: root("blocked"), activeSessionId: "other" } },
      workspaces: [{ id: "w1", name: "Workspace 1" }],
    };
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ paneId: "s1" }));
    expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({ paneId: "s2" }));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Workspace 1", expect.objectContaining({ description: "loud — Needs you" }));
  });

  it("logs a notification-center entry and toasts for a session exiting in a background (non-active) workspace", () => {
    renderHook(() => useNotificationWatcher());
    const prev = {
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "working", name: "agent" } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      layouts: {
        w1: { root: makeLeaf({ sessionId: "focused-in-w1", status: "working" } as unknown as Session), activeSessionId: "focused-in-w1" },
        w2: { root: makeLeaf({ sessionId: "s1", status: "exited", name: "agent" } as unknown as Session), activeSessionId: "s1" },
      },
      workspaces: [{ id: "w2", name: "Workspace 2" }],
    };
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "exited",
        workspaceId: "w2",
        paneId: "s1",
        message: "Workspace 2 — agent — Exited",
      }),
    );
    // A pane of a backgrounded workspace does not toast its own exit, so there
    // is nothing to double up with — the generic toast
    // must fire here, otherwise this exact scenario (issue #238) goes silent
    // again while the window is focused.
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("does not double-toast a non-focused pane's exit in the active workspace (pane-level onExit already toasts it)", () => {
    renderHook(() => useNotificationWatcher());
    // Same two-pane-split shape as makeSameWorkspaceOtherPaneTransition, driven
    // into "exited" instead of "blocked".
    const root = (status: string) => ({
      id: "split",
      type: "split" as const,
      direction: "horizontal" as const,
      children: [
        makeLeaf({ sessionId: "s1", status: "working" } as unknown as Session),
        makeLeaf({ sessionId: "s2", status } as unknown as Session),
      ],
      sizes: [0.5, 0.5],
    });
    const exitPrev = { layouts: { w1: { root: root("working"), activeSessionId: "s1" } } };
    const exitState = {
      activeId: "w1",
      layouts: { w1: { root: root("exited"), activeSessionId: "s1" } },
      workspaces: [{ id: "w1", name: "Workspace 1" }],
    };
    fireTransition(exitState, exitPrev);

    expect(toast).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ type: "exited", paneId: "s2" }));
  });

  it("still reaches the user for a background-workspace exit via a system notification when unfocused", async () => {
    renderHook(() => useNotificationWatcher());
    await Promise.resolve();
    await Promise.resolve();
    focusHandler!(false);

    const prev = {
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "working", name: "agent" } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      layouts: {
        w1: { root: makeLeaf({ sessionId: "focused-in-w1", status: "working" } as unknown as Session), activeSessionId: "focused-in-w1" },
        w2: { root: makeLeaf({ sessionId: "s1", status: "exited", name: "agent" } as unknown as Session), activeSessionId: "s1" },
      },
      workspaces: [{ id: "w2", name: "Workspace 2" }],
    };
    fireTransition(state, prev);
    await Promise.resolve();
    await Promise.resolve();

    expect(toast).not.toHaveBeenCalled();
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("does not notify for a session exiting in a muted background workspace", () => {
    renderHook(() => useNotificationWatcher());
    const prev = {
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "working", name: "agent" } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      layouts: {
        w1: { root: makeLeaf({ sessionId: "focused-in-w1", status: "working" } as unknown as Session), activeSessionId: "focused-in-w1" },
        w2: { root: makeLeaf({ sessionId: "s1", status: "exited", name: "agent" } as unknown as Session), activeSessionId: "s1" },
      },
      workspaces: [{ id: "w2", name: "Workspace 2", muted: true }],
    };
    fireTransition(state, prev);

    expect(mockPush).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("still notifies a non-focused pane in the active workspace even while the window is focused", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeSameWorkspaceOtherPaneTransition();
    fireTransition(state, prev);

    expect(toast).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({ type: "blocked", workspaceId: "w1", paneId: "s2" }),
    );
  });

  it("pushes a born-read event for a transition on the focused pane (session.unread stays false)", () => {
    renderHook(() => useNotificationWatcher());
    const prev = {
      layouts: { w1: { root: makeLeaf({ sessionId: "s1", status: "working", unread: false } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      layouts: { w1: { root: makeLeaf({ sessionId: "s1", status: "blocked", unread: false } as unknown as Session), activeSessionId: "s1" } },
      workspaces: [{ id: "w1", name: "Workspace 1" }],
    };
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ paneId: "s1", read: true }));
  });

  it("pushes an unread event for a focused-pane transition while the app window is blurred (#405 fix)", () => {
    renderHook(() => useNotificationWatcher());
    focusHandler!(false);
    const prev = {
      layouts: { w1: { root: makeLeaf({ sessionId: "s1", status: "working", unread: false } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      // applySessionEvent (the real store, not this mock) is what actually
      // flips unread true here now that its isFocusedSession gate also
      // checks windowFocused — this test's fixture stands in for that
      // already-applied result, since useNotificationWatcher only reads
      // session.unread, never recomputes it.
      layouts: { w1: { root: makeLeaf({ sessionId: "s1", status: "blocked", unread: true } as unknown as Session), activeSessionId: "s1" } },
      workspaces: [{ id: "w1", name: "Workspace 1" }],
    };
    fireTransition(state, prev);

    // Matches shouldNotify's own system-notify decision for this exact case
    // (focused pane, but the OS window itself is blurred) — the dot/bell and
    // the system notification must agree instead of diverging.
    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ paneId: "s1", read: false }));
  });

  it("pushes an unread event for a transition on a background pane (session.unread goes true)", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    (prev.layouts.w2.root as any).session.unread = false;
    (state.layouts.w2.root as any).session.unread = true;
    fireTransition(state, prev);

    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ paneId: "s1", read: false }));
  });

  it("marks the notification log's session read when unread clears with no status change (#257)", () => {
    renderHook(() => useNotificationWatcher());
    // Opening the workspace directly clears session.unread without any status
    // transition at all — diffTransitions alone would never see this.
    const prev = {
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "blocked", unread: true } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w2",
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "blocked", unread: false } as unknown as Session), activeSessionId: "s1" } },
      workspaces: [{ id: "w2", name: "Workspace 2" }],
    };
    fireTransition(state, prev);

    expect(mockMarkSessionRead).toHaveBeenCalledTimes(1);
    expect(mockMarkSessionRead).toHaveBeenCalledWith("w2", "s1");
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("does not mark the session read when unread is already false", () => {
    renderHook(() => useNotificationWatcher());
    const prev = {
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "working", unread: false } as unknown as Session), activeSessionId: "s1" } },
    };
    const state = {
      activeId: "w1",
      layouts: { w2: { root: makeLeaf({ sessionId: "s1", status: "blocked", unread: false } as unknown as Session), activeSessionId: "s1" } },
      workspaces: [{ id: "w2", name: "Workspace 2" }],
    };
    fireTransition(state, prev);

    expect(mockMarkSessionRead).not.toHaveBeenCalled();
  });

  it("does not mark the session read when unread flips from false to true", () => {
    renderHook(() => useNotificationWatcher());
    const { state, prev } = makeTransition();
    (prev.layouts.w2.root as any).session.unread = false;
    (state.layouts.w2.root as any).session.unread = true;
    fireTransition(state, prev);

    expect(mockMarkSessionRead).not.toHaveBeenCalled();
  });

  describe("with an automatic check", () => {
    let settle!: (text?: string) => void;
    const layoutOf = (status: string, finishedAt?: number) => ({
      w2: { root: makeLeaf({ sessionId: "s1", kind: "agent", status, name: "agent", finishedAt, unread: status === "done" } as unknown as Session), activeSessionId: "s1" },
    });
    const finish = (finishedAt: number | null = 5) => {
      const state = { activeId: "w1", layouts: layoutOf("done", finishedAt ?? undefined), workspaces: [{ id: "w2", name: "Workspace 2" }] as { id: string; name: string; muted?: boolean }[] };
      fireTransition(state, { layouts: layoutOf("working") });
      return state;
    };
    const flush = () => vi.advanceTimersByTimeAsync(0);

    beforeEach(() => {
      vi.useFakeTimers();
      mockCheckAfterTurn.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
      renderHook(() => useNotificationWatcher());
    });
    afterEach(() => {
      vi.useRealTimers();
      mockCheckAfterTurn.mockReset();
    });

    it("logs the turn at once, and notifies with the result", async () => {
      finish();
      expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ type: "done", read: false }));
      expect(toast).not.toHaveBeenCalled();
      settle("Check failed: pnpm check");
      await flush();
      expect(toast).toHaveBeenCalledExactlyOnceWith("Workspace 2", expect.objectContaining({ description: "agent — Finished. Check failed: pnpm check" }));
      expect(mockPush).toHaveBeenCalledTimes(1);
    });

    it("notifies without a result when there is none, when the check breaks, or after 10 minutes", async () => {
      const plain = expect.objectContaining({ description: "agent — Finished" });
      finish();
      settle();
      await flush();
      expect(toast).toHaveBeenLastCalledWith("Workspace 2", plain);

      mockCheckAfterTurn.mockReturnValue(Promise.reject(new Error("no")));
      finish();
      await flush();
      expect(toast).toHaveBeenCalledTimes(2);

      mockCheckAfterTurn.mockReturnValue(new Promise(() => {}));
      finish();
      await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
      expect(toast).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(toast).toHaveBeenCalledTimes(3);
      expect(toast).toHaveBeenLastCalledWith("Workspace 2", plain);
    });

    it("goes by the focus and the mute at the time it is sent", async () => {
      finish();
      focusHandler!(false);
      settle("Check passed: pnpm check");
      await flush();
      expect(toast).not.toHaveBeenCalled();
      expect(sendNotification).toHaveBeenCalledExactlyOnceWith({ title: "Workspace 2", body: "agent — Finished. Check passed: pnpm check" });

      mockCheckAfterTurn.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
      finish().workspaces[0].muted = true;
      settle();
      await flush();
      expect(sendNotification).toHaveBeenCalledTimes(1);
      expect(mockAnnounce).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["pane", (state: ReturnType<typeof finish>) => { state.layouts.w2.root = null as never; }],
      ["workspace", (state: ReturnType<typeof finish>) => { state.workspaces = []; }],
    ])("drops the notification of a %s that is gone", async (_name, remove) => {
      remove(finish());
      settle("Check passed: pnpm check");
      await flush();
      expect(toast).not.toHaveBeenCalled();
      expect(sendNotification).not.toHaveBeenCalled();
      expect(mockAnnounce).not.toHaveBeenCalled();
    });

    it("does not wait when the project has none, or no turn ended", () => {
      finish(null);
      expect(mockCheckAfterTurn).not.toHaveBeenCalled();
      mockCheckAfterTurn.mockReturnValue(null);
      finish();
      expect(toast).toHaveBeenCalledTimes(2);
    });
  });
});
