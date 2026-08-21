import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { detectDevServer, confirmPortListening, createDevServerTracker } = await import("./devServerDetector");

describe("detectDevServer", () => {
  it("detects Vite format", () => {
    expect(detectDevServer("  ➜  Local: http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("detects Next.js format", () => {
    expect(detectDevServer("ready - started server on 0.0.0.0:3000, url: http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("detects CRA format", () => {
    expect(detectDevServer("Local:            http://localhost:3000/")).toBe("http://localhost:3000");
  });

  it("detects 127.0.0.1 variant", () => {
    expect(detectDevServer("Listening on http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
  });

  it("returns null for plain output", () => {
    expect(detectDevServer("compiling... done in 1.2s")).toBeNull();
  });

  it("returns null for partial URL that does not match pattern", () => {
    expect(detectDevServer("Local: http://localh")).toBeNull();
  });

  it("returns null when a bare localhost URL appears without a ready marker", () => {
    expect(detectDevServer("curl http://localhost:5173/api/health")).toBeNull();
  });

  it("returns null for a Node inspector URL with no ready marker", () => {
    expect(detectDevServer("Debugger listening on ws://127.0.0.1:9229/abc")).toBeNull();
  });

  it("does not let an unrelated line's URL ride in on another line's ready marker", () => {
    const text = "Local: starting dev server...\ncurl http://localhost:9999/health";
    expect(detectDevServer(text)).toBeNull();
  });

  it("prefers the later ready-marker line when a dev server restarts on a new port", () => {
    const text = "Local: http://localhost:5173/\nLocal: http://localhost:5174/";
    expect(detectDevServer(text)).toBe("http://localhost:5174");
  });

  it("detects Next.js 'ready in' marker", () => {
    expect(detectDevServer("ready in 320ms, Local: http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("detects Express-style 'started server' marker on its own", () => {
    expect(detectDevServer("started server, http://localhost:4000")).toBe("http://localhost:4000");
  });

  it("prefers the last URL when a single ready-marker line has two", () => {
    const text = "Local: http://localhost:5173/, http://localhost:5174/";
    expect(detectDevServer(text)).toBe("http://localhost:5174");
  });
});

describe("confirmPortListening", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("asks the backend to check the URL's port", async () => {
    mockInvoke.mockResolvedValue(true);
    await confirmPortListening("http://localhost:5173");
    expect(mockInvoke).toHaveBeenCalledWith("is_port_listening", { port: 5173 });
  });

  it("resolves true when the backend confirms the port is listening", async () => {
    mockInvoke.mockResolvedValue(true);
    await expect(confirmPortListening("http://127.0.0.1:8080")).resolves.toBe(true);
  });

  it("resolves false when the backend reports nothing is listening", async () => {
    mockInvoke.mockResolvedValue(false);
    await expect(confirmPortListening("http://localhost:5173")).resolves.toBe(false);
  });

  it("resolves false when the invoke call rejects", async () => {
    mockInvoke.mockRejectedValue(new Error("no backend"));
    await expect(confirmPortListening("http://localhost:5173")).resolves.toBe(false);
  });

  it("resolves false without calling invoke when the URL has no port", async () => {
    await expect(confirmPortListening("http://localhost")).resolves.toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("resolves false without throwing for a port number the URL parser rejects", async () => {
    await expect(confirmPortListening("http://localhost:999999")).resolves.toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

describe("createDevServerTracker", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("dispatches the URL once the backend confirms it is listening", async () => {
    mockInvoke.mockResolvedValue(true);
    const onListening = vi.fn();
    const feed = createDevServerTracker(onListening, () => false);
    feed("Local: http://localhost:5173/\n");
    await vi.waitFor(() => expect(onListening).toHaveBeenCalledWith("http://localhost:5173"));
  });

  it("does not dispatch when the backend reports nothing is listening", async () => {
    mockInvoke.mockResolvedValue(false);
    const onListening = vi.fn();
    const feed = createDevServerTracker(onListening, () => false);
    feed("Local: http://localhost:5173/\n");
    await Promise.resolve();
    await Promise.resolve();
    expect(onListening).not.toHaveBeenCalled();
  });

  it("does not dispatch once the session is disposed before the check resolves", async () => {
    let resolveListening: ((listening: boolean) => void) | undefined;
    mockInvoke.mockImplementation(() => new Promise((resolve) => { resolveListening = resolve; }));
    const onListening = vi.fn();
    let disposed = false;
    const feed = createDevServerTracker(onListening, () => disposed);
    feed("Local: http://localhost:5173/\n");
    disposed = true;
    resolveListening?.(true);
    await Promise.resolve();
    expect(onListening).not.toHaveBeenCalled();
  });

  it("does not re-probe the same URL again within the throttle window", async () => {
    mockInvoke.mockResolvedValue(true);
    const onListening = vi.fn();
    const feed = createDevServerTracker(onListening, () => false);
    feed("Local: http://localhost:5173/\n");
    feed("more output\n");
    await vi.waitFor(() => expect(onListening).toHaveBeenCalled());
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("retries a previously failed URL after the throttle window elapses", async () => {
    vi.useFakeTimers();
    try {
      mockInvoke.mockResolvedValue(false);
      const onListening = vi.fn();
      const feed = createDevServerTracker(onListening, () => false);
      feed("Local: http://localhost:5173/\n");
      await vi.advanceTimersByTimeAsync(0);
      expect(mockInvoke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1500);
      feed("Local: http://localhost:5173/\n");
      await vi.advanceTimersByTimeAsync(0);
      expect(mockInvoke).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a stale resolution for a URL superseded by a newer detection", async () => {
    const resolvers: Record<string, (listening: boolean) => void> = {};
    mockInvoke.mockImplementation((_cmd: string, args?: { port: number }) =>
      new Promise((resolve) => { resolvers[String(args?.port)] = resolve; }),
    );
    const onListening = vi.fn();
    const feed = createDevServerTracker(onListening, () => false);
    feed("Local: http://localhost:5173/\n");
    feed("Local: http://localhost:5174/\n");
    resolvers["5173"]?.(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(onListening).not.toHaveBeenCalledWith("http://localhost:5173");
    resolvers["5174"]?.(true);
    await vi.waitFor(() => expect(onListening).toHaveBeenCalledWith("http://localhost:5174"));
  });

  it("reassembles a URL split across two feed calls via the rolling tail", async () => {
    mockInvoke.mockResolvedValue(true);
    const onListening = vi.fn();
    const feed = createDevServerTracker(onListening, () => false);
    feed("Local: http://local");
    feed("host:5173/\n");
    await vi.waitFor(() => expect(onListening).toHaveBeenCalledWith("http://localhost:5173"));
  });
});
