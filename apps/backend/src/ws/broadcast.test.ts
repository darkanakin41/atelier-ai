import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSubscriber = vi.hoisted(() => ({ events: { on: vi.fn() }, notifications: { on: vi.fn() } }));
vi.mock("pg-listen", () => ({ default: vi.fn(() => mockSubscriber) }));

const mockGetEventById = vi.hoisted(() => vi.fn());
vi.mock("../db/ptyEvents.js", () => ({ getEventById: mockGetEventById }));

const mockGetStatusEventById = vi.hoisted(() => vi.fn());
vi.mock("../db/statusEvents.js", () => ({ getStatusEventById: mockGetStatusEventById }));

const WS_OPEN = 1;

function fakeSocket(readyState: number = WS_OPEN) {
  const handlers: Record<string, () => void> = {};
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn((event: string, cb: () => void) => { handlers[event] = cb; }),
    triggerClose: () => handlers.close?.(),
  };
}

describe("ws/broadcast", () => {
  beforeEach(() => vi.clearAllMocks());

  it("registers a watcher on subscriber.notifications", async () => {
    await import("./broadcast.js");
    expect(mockSubscriber.notifications.on).toHaveBeenCalledWith("pty_session_events", expect.any(Function));
  });

  it("sends a chunk frame to registered watchers of that session", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-1", socket as never);

    await handleNotification({ sessionId: "sess-1", kind: "chunk", eventId: 42 });

    expect(mockGetEventById).toHaveBeenCalledWith(42);
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "chunk", eventId: 42, ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }),
    );
  });

  it("does not send to watchers of a different session", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-other", socket as never);

    await handleNotification({ sessionId: "sess-1", kind: "chunk", eventId: 42 });

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("sends a controlChanged frame to watchers without closing them", async () => {
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-control", socket as never);

    const controllerMachineId = "00000000-0000-4000-8000-000000000099";
    await handleNotification({ sessionId: "sess-control", kind: "controlChanged", controllerMachineId });

    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "controlChanged", controllerMachineId }),
    );
    expect(socket.close).not.toHaveBeenCalled();
  });

  it("sends a controlChanged frame with a null controllerMachineId", async () => {
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-control-null", socket as never);

    await handleNotification({ sessionId: "sess-control-null", kind: "controlChanged", controllerMachineId: null });

    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "controlChanged", controllerMachineId: null }),
    );
  });

  it("sends a statusEvent frame to registered watchers of that session", async () => {
    mockGetStatusEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", event: "tool", toolName: "Edit", toolTarget: "foo.rs" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-status", socket as never);

    await handleNotification({ sessionId: "sess-status", kind: "statusEvent", eventId: 7 });

    expect(mockGetStatusEventById).toHaveBeenCalledWith(7);
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "statusEvent",
        eventId: 7,
        ts: "2024-01-01T00:00:00.000Z",
        event: "tool",
        toolName: "Edit",
        toolTarget: "foo.rs",
      }),
    );
  });

  it("does not fetch the status event when the session has no watchers", async () => {
    const { handleNotification } = await import("./broadcast.js");

    await handleNotification({ sessionId: "sess-status-no-watchers", kind: "statusEvent", eventId: 8 });

    expect(mockGetStatusEventById).not.toHaveBeenCalled();
  });

  it("does not send a statusEvent frame when no row is found", async () => {
    mockGetStatusEventById.mockResolvedValue(undefined);
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-status-missing", socket as never);

    await handleNotification({ sessionId: "sess-status-missing", kind: "statusEvent", eventId: 9 });

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("closes and clears watchers on a closed notification", async () => {
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-2", socket as never);

    await handleNotification({ sessionId: "sess-2", kind: "closed" });

    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "closed" }));
    expect(socket.close).toHaveBeenCalledWith(1000, "session closed");
  });

  it("removes a watcher when its socket closes", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-3", socket as never);
    socket.triggerClose();

    await handleNotification({ sessionId: "sess-3", kind: "chunk", eventId: 1 });

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("does not fetch the event when the session has no watchers", async () => {
    const { handleNotification } = await import("./broadcast.js");

    await handleNotification({ sessionId: "sess-no-watchers", kind: "chunk", eventId: 99 });

    expect(mockGetEventById).not.toHaveBeenCalled();
  });

  it("ignores a malformed payload", async () => {
    const { handleNotification } = await import("./broadcast.js");
    await expect(handleNotification({ bogus: true })).resolves.toBeUndefined();
  });

  it("catches and logs a rejected DB read instead of propagating", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetEventById.mockRejectedValue(new Error("db down"));
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-err", socket as never);

    await expect(
      handleNotification({ sessionId: "sess-err", kind: "chunk", eventId: 7 }),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    expect(socket.send).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("skips a non-OPEN socket and still delivers to the other watchers", async () => {
    mockGetEventById.mockResolvedValue({ ts: "t", data: "d" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const openSocket = fakeSocket(WS_OPEN);
    const closingSocket = fakeSocket(2);
    registerWatcher("sess-mix", openSocket as never);
    registerWatcher("sess-mix", closingSocket as never);

    await handleNotification({ sessionId: "sess-mix", kind: "chunk", eventId: 5 });

    expect(closingSocket.send).not.toHaveBeenCalled();
    expect(openSocket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "chunk", eventId: 5, ts: "t", data: "d" }),
    );
  });

  it("delivers chunks in arrival order even when DB reads resolve out of order", async () => {
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-ser", socket as never);

    let resolveFirst!: (v: unknown) => void;
    let resolveSecond!: (v: unknown) => void;
    const first = new Promise((r) => { resolveFirst = r; });
    const second = new Promise((r) => { resolveSecond = r; });
    mockGetEventById.mockReturnValueOnce(first).mockReturnValueOnce(second);

    const p1 = handleNotification({ sessionId: "sess-ser", kind: "chunk", eventId: 1 });
    const p2 = handleNotification({ sessionId: "sess-ser", kind: "chunk", eventId: 2 });

    resolveSecond({ ts: "t2", data: "second" });
    resolveFirst({ ts: "t1", data: "first" });
    await Promise.all([p1, p2]);

    expect(socket.send.mock.calls.map((c) => c[0])).toEqual([
      JSON.stringify({ type: "chunk", eventId: 1, ts: "t1", data: "first" }),
      JSON.stringify({ type: "chunk", eventId: 2, ts: "t2", data: "second" }),
    ]);
  });
});
