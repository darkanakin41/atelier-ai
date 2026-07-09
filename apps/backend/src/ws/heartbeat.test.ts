import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { attachHeartbeat } from "./heartbeat.js";

function fakeSocket() {
  const handlers: Record<string, () => void> = {};
  return {
    ping: vi.fn(),
    terminate: vi.fn(),
    on: vi.fn((event: string, cb: () => void) => { handlers[event] = cb; }),
    triggerPong: () => handlers.pong?.(),
    triggerClose: () => handlers.close?.(),
  };
}

describe("attachHeartbeat", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pings on the first interval tick", () => {
    const socket = fakeSocket();
    attachHeartbeat(socket as never);
    vi.advanceTimersByTime(30_000);
    expect(socket.ping).toHaveBeenCalledTimes(1);
    expect(socket.terminate).not.toHaveBeenCalled();
  });

  it("terminates the connection when no pong arrives before the next tick", () => {
    const socket = fakeSocket();
    attachHeartbeat(socket as never);
    vi.advanceTimersByTime(30_000); // sends first ping
    vi.advanceTimersByTime(30_000); // no pong replied — terminate
    expect(socket.terminate).toHaveBeenCalledTimes(1);
  });

  it("keeps the connection alive when a pong arrives between pings", () => {
    const socket = fakeSocket();
    attachHeartbeat(socket as never);
    vi.advanceTimersByTime(30_000); // sends first ping
    socket.triggerPong();
    vi.advanceTimersByTime(30_000); // pong seen — sends second ping instead of terminating
    expect(socket.terminate).not.toHaveBeenCalled();
    expect(socket.ping).toHaveBeenCalledTimes(2);
  });

  it("clears the interval on close, so no further pings/terminates fire", () => {
    const socket = fakeSocket();
    attachHeartbeat(socket as never);
    socket.triggerClose();
    vi.advanceTimersByTime(120_000);
    expect(socket.ping).not.toHaveBeenCalled();
    expect(socket.terminate).not.toHaveBeenCalled();
  });
});
