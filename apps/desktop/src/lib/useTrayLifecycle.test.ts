import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import type { WorkspaceLayout } from "@/store/workspaces";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({ destroy: vi.fn() })),
}));

describe("useTrayLifecycle", () => {
  beforeEach(() => {
    eventApi.listen.mockReset();
  });

  it("invokes unlisten immediately when cleanup runs before listen() resolves", async () => {
    const unlisten = vi.fn();
    let resolveListen!: (fn: () => void) => void;
    eventApi.listen.mockReturnValue(
      new Promise<() => void>((resolve) => { resolveListen = resolve; }),
    );

    const { unmount } = renderHook(() =>
      useTrayLifecycle({} as Record<string, WorkspaceLayout>, vi.fn()),
    );

    unmount();
    resolveListen(unlisten);
    await Promise.resolve();

    expect(unlisten).toHaveBeenCalledOnce();
  });
});
