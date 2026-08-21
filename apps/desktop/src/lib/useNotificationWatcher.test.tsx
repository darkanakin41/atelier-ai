import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { toast } from "sonner";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { useSettings } from "@/store/settings";
import type { NotificationSettings } from "./notifications";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => "granted"),
  sendNotification: vi.fn(),
}));

let focusHandler: ((e: { payload: boolean }) => void) | undefined;
const mockUnfocus = vi.fn();
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: vi.fn(async (cb: (e: { payload: boolean }) => void) => {
      focusHandler = cb;
      return mockUnfocus;
    }),
  }),
}));

const mockUnsub = vi.fn();
let subscribeListener: ((layouts: any, prevLayouts: any) => void) | undefined;
let mockState: any;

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
    getState: vi.fn(() => mockState),
  },
}));

vi.mock("@/store/settings", () => ({
  useSettings: { getState: vi.fn() },
}));

const mockPush = vi.fn();
vi.mock("@/store/notifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/notifications")>();
  return {
    ...actual,
    useNotifications: { getState: () => ({ push: mockPush }) },
  };
});

import { useNotificationWatcher } from "./useNotificationWatcher";

const FULL_SETTINGS: NotificationSettings = {
  enabled: true,
  onBlocked: true,
  onDone: true,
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
  setSettings({});
});

describe("useNotificationWatcher", () => {
  it("focused transition fires a toast (and not a system notification)", async () => {
    renderHook(() => useNotificationWatcher());
    expect(subscribeListener).toBeDefined();

    const { state, prev } = makeTransition();
    fireTransition(state, prev);

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Workspace 2", { description: "agent — Needs your input" });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("unfocused transition fires a system notification and no toast", async () => {
    renderHook(() => useNotificationWatcher());
    // flush the onFocusChanged promise so focusHandler is captured
    await Promise.resolve();
    await Promise.resolve();
    expect(focusHandler).toBeDefined();
    focusHandler!({ payload: false });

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
        message: "Workspace 2 — agent — Needs your input",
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
    expect(toast).toHaveBeenCalledWith("Workspace 1", { description: "loud — Needs your input" });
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
    // A backgrounded workspace has no WorkspacePaneLayer mounted, so no
    // pane-level onExit toast exists to double up with — the generic toast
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
    focusHandler!({ payload: false });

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
});
