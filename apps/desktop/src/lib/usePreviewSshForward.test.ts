import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { usePreviewSshForward } from "./usePreviewSshForward";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

beforeEach(() => {
  vi.clearAllMocks();
  // Default resolve for preview_ssh_forward_close (and any unconfigured call) —
  // individual tests layer mockResolvedValueOnce/mockRejectedValueOnce on top
  // for preview_ssh_forward_open's specific outcome.
  mockInvoke.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("usePreviewSshForward", () => {
  it("passes the url through unchanged when remoteHost is undefined", () => {
    const { result } = renderHook(() => usePreviewSshForward("ws-1", undefined, "http://localhost:5173"));
    expect(result.current).toMatchObject({ resolvedUrl: "http://localhost:5173", error: null });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("passes null through unchanged when url is null, even for a remote workspace", () => {
    const { result } = renderHook(() => usePreviewSshForward("ws-1", "myhost", null));
    expect(result.current).toMatchObject({ resolvedUrl: null, error: null });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("opens a forward for a remote workspace and resolves to the forwarded local URL", async () => {
    mockInvoke.mockResolvedValueOnce(15000);
    const { result } = renderHook(() => usePreviewSshForward("ws-1", "myhost", "http://localhost:5173"));

    expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
      id: "ws-1",
      host: "myhost",
      remotePort: 5173,
    });

    await waitFor(() =>
      expect(result.current).toMatchObject({ resolvedUrl: "http://127.0.0.1:15000", error: null }),
    );
  });

  it("sets an error and no resolvedUrl when the url isn't a localhost dev-server URL", () => {
    const { result } = renderHook(() => usePreviewSshForward("ws-1", "myhost", "http://example.com"));
    expect(result.current.resolvedUrl).toBeNull();
    expect(result.current.error).toContain("not a localhost dev-server URL");
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_ssh_forward_open", expect.anything());
  });

  it("sets an error when preview_ssh_forward_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("connection refused");
    const { result } = renderHook(() => usePreviewSshForward("ws-1", "myhost", "http://localhost:5173"));

    await waitFor(() => expect(result.current.error).toContain("connection refused"));
    expect(result.current.resolvedUrl).toBeNull();
  });

  it("closes the forward on unmount", async () => {
    mockInvoke.mockResolvedValueOnce(15000);
    const { unmount } = renderHook(() => usePreviewSshForward("ws-1", "myhost", "http://localhost:5173"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", expect.anything()));

    unmount();

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "ws-1" }),
    );
  });

  it("closes the old forward and opens a new one when the url changes", async () => {
    mockInvoke.mockResolvedValueOnce(15000).mockResolvedValueOnce(15001);
    const { rerender } = renderHook(
      ({ url }: { url: string }) => usePreviewSshForward("ws-1", "myhost", url),
      { initialProps: { url: "http://localhost:5173" } },
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_ssh_forward_open",
        expect.objectContaining({ remotePort: 5173 }),
      ),
    );

    rerender({ url: "http://localhost:3000" });

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "ws-1" }),
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_ssh_forward_open",
        expect.objectContaining({ remotePort: 3000 }),
      ),
    );
  });

  it("ignores a late-resolving open from a torn-down effect", async () => {
    let resolveFirst!: (port: number) => void;
    mockInvoke.mockImplementation((cmd: string, args: { remotePort?: number }) => {
      if (cmd !== "preview_ssh_forward_open") return Promise.resolve(undefined);
      if (args.remotePort === 5173) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve(15001);
    });

    const { rerender, result } = renderHook(
      ({ url }: { url: string }) => usePreviewSshForward("ws-1", "myhost", url),
      { initialProps: { url: "http://localhost:5173" } },
    );

    rerender({ url: "http://localhost:3000" });
    await waitFor(() => expect(result.current.resolvedUrl).toBe("http://127.0.0.1:15001"));

    // The first (torn-down) open now resolves — it must not clobber the current state.
    resolveFirst(15000);
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.resolvedUrl).toBe("http://127.0.0.1:15001");
  });

  it("falls back to pass-through when remoteHost is cleared after being set", async () => {
    mockInvoke.mockResolvedValueOnce(15000);
    const { rerender, result } = renderHook(
      ({ remoteHost }: { remoteHost: string | undefined }) =>
        usePreviewSshForward("ws-1", remoteHost, "http://localhost:5173"),
      { initialProps: { remoteHost: "myhost" as string | undefined } },
    );
    await waitFor(() => expect(result.current.resolvedUrl).toBe("http://127.0.0.1:15000"));

    mockInvoke.mockClear();
    rerender({ remoteHost: undefined });

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "ws-1" }),
    );
    expect(result.current).toMatchObject({ resolvedUrl: "http://localhost:5173", error: null });
  });

  it("does not close a forward until the in-flight open settles when the url changes", async () => {
    let resolveFirst!: (port: number) => void;
    mockInvoke.mockImplementation((cmd: string, args: { remotePort?: number }) => {
      if (cmd === "preview_ssh_forward_open" && args.remotePort === 5173) {
        return new Promise((resolve) => { resolveFirst = resolve; });
      }
      return Promise.resolve(15001);
    });

    const { rerender } = renderHook(
      ({ url }: { url: string }) => usePreviewSshForward("ws-1", "myhost", url),
      { initialProps: { url: "http://localhost:5173" } },
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_ssh_forward_open",
        expect.objectContaining({ remotePort: 5173 }),
      ),
    );

    // Tear down effect A while its open is still pending — close must NOT fire yet.
    rerender({ url: "http://localhost:3000" });
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_ssh_forward_close", { id: "ws-1" });

    // Once the pending open settles, close fires — strictly after open's server effect.
    resolveFirst(15000);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "ws-1" }),
    );
  });

  it("scopes forwards by paneId — two hooks with different paneIds open independent forwards and don't collide", async () => {
    mockInvoke.mockImplementation((cmd: string, args: { id?: string }) => {
      if (cmd === "preview_ssh_forward_open") return Promise.resolve(args.id === "pane-a" ? 15000 : 15001);
      return Promise.resolve(undefined);
    });

    const { unmount: unmountA } = renderHook(() =>
      usePreviewSshForward("pane-a", "myhost", "http://localhost:5173"),
    );
    renderHook(() => usePreviewSshForward("pane-b", "myhost", "http://localhost:5173"));

    expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
      id: "pane-a",
      host: "myhost",
      remotePort: 5173,
    });
    expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
      id: "pane-b",
      host: "myhost",
      remotePort: 5173,
    });

    unmountA();
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "pane-a" }),
    );
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_ssh_forward_close", { id: "pane-b" });
  });

  it("dismissError clears the error", async () => {
    mockInvoke.mockRejectedValueOnce("connection refused");
    const { result } = renderHook(() => usePreviewSshForward("ws-1", "myhost", "http://localhost:5173"));
    await waitFor(() => expect(result.current.error).toContain("connection refused"));

    act(() => result.current.dismissError());
    expect(result.current.error).toBeNull();
  });
});
