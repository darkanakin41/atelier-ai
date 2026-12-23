import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { useDiffReviews } from "@/store/diffReviews";
import { useSettings } from "@/store/settings";
import type { WorkspaceLayout } from "@/store/workspaces";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

const windowApi = vi.hoisted(() => ({ destroy: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({ destroy: windowApi.destroy })),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

describe("useTrayLifecycle", () => {
  beforeEach(() => {
    eventApi.listen.mockReset();
    windowApi.destroy.mockReset();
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

  it("flushes pending layout and review writes before destroying the window on quit", async () => {
    let quitHandler!: () => void | Promise<void>;
    eventApi.listen.mockImplementation((_event: string, cb: () => void | Promise<void>) => {
      quitHandler = cb;
      return Promise.resolve(() => {});
    });
    const flushSpy = vi.spyOn(useSettings.getState(), "flushLayoutPersist").mockResolvedValue(undefined);
    const reviewsSpy = vi.spyOn(useDiffReviews.getState(), "flush").mockResolvedValue(undefined);

    renderHook(() => useTrayLifecycle({} as Record<string, WorkspaceLayout>, vi.fn()));
    await Promise.resolve();
    await quitHandler();

    expect(flushSpy).toHaveBeenCalled();
    expect(windowApi.destroy).toHaveBeenCalled();
    expect(flushSpy.mock.invocationCallOrder[0]).toBeLessThan(windowApi.destroy.mock.invocationCallOrder[0]);
    expect(reviewsSpy.mock.invocationCallOrder[0]).toBeLessThan(windowApi.destroy.mock.invocationCallOrder[0]);
    flushSpy.mockRestore();
    reviewsSpy.mockRestore();
  });
});
