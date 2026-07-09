import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/store/backend", () => ({
  useBackend: {
    getState: () => ({ url: "http://localhost:3000" }),
  },
}));

let instances: MockWebSocket[] = [];

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readonly url: string;
  readyState = MockWebSocket.OPEN;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.(new Event("close"));
  });
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    instances.push(this);
  }
}

vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));

const { MachineControlClient } = await import("./MachineControlClient");

const MACHINE_ID = "11111111-1111-1111-1111-111111111111";

function message(payload: unknown) {
  return new MessageEvent("message", { data: JSON.stringify(payload) });
}

beforeEach(() => {
  instances = [];
});

describe("MachineControlClient.connect", () => {
  it("opens a websocket to the machine's control endpoint", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    expect(instances).toHaveLength(1);
    expect(instances[0].url).toBe(`ws://localhost:3000/machines/${MACHINE_ID}/control`);
  });
});

describe("MachineControlClient command handling", () => {
  it("replies with launchError for a launchWorkspace command (not implemented yet)", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    ws.onmessage?.(message({
      type: "launchWorkspace",
      requestId: "550e8400-e29b-41d4-a716-446655440000",
      workspaceId: "660e8400-e29b-41d4-a716-446655440001",
      requestingMachineId: "770e8400-e29b-41d4-a716-446655440002",
    }));

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({
      type: "launchError",
      requestId: "550e8400-e29b-41d4-a716-446655440000",
      message: "relay launch is not implemented yet",
    }));
  });

  it("does not reply to a writeInput command", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    ws.onmessage?.(message({ type: "writeInput", sessionId: "550e8400-e29b-41d4-a716-446655440000", data: "aGVsbG8=" }));

    expect(ws.send).not.toHaveBeenCalled();
  });

  it("ignores a message that isn't valid JSON", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    expect(() => ws.onmessage?.(new MessageEvent("message", { data: "not json" }))).not.toThrow();
    expect(ws.send).not.toHaveBeenCalled();
  });

  it("ignores a message that doesn't match any known command shape", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    ws.onmessage?.(message({ type: "bogus" }));

    expect(ws.send).not.toHaveBeenCalled();
  });
});

describe("MachineControlClient.send", () => {
  it("sends when the socket is open", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    client.send({ type: "launchAck", requestId: "id-1", sessionId: "sess-1" });
    expect(instances[0].send).toHaveBeenCalledWith(
      JSON.stringify({ type: "launchAck", requestId: "id-1", sessionId: "sess-1" }),
    );
  });

  it("does not send when the socket is not open", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].readyState = MockWebSocket.CLOSED;
    client.send({ type: "launchAck", requestId: "id-1", sessionId: "sess-1" });
    expect(instances[0].send).not.toHaveBeenCalled();
  });
});

describe("MachineControlClient reconnect", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reconnects with backoff after an unexpected close", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onclose?.(new Event("close"));

    expect(instances).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(2);
  });

  it("doubles the backoff on each successive unexpected close", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onclose?.(new Event("close"));
    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(2);

    instances[1].onclose?.(new Event("close"));
    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(2); // not yet — backoff doubled to 2s
    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(3);
  });

  it("resets the backoff after a successful open", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onclose?.(new Event("close"));
    vi.advanceTimersByTime(1_000);
    instances[1].onopen?.(new Event("open"));
    instances[1].onclose?.(new Event("close"));

    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(3); // backoff back to 1s, not 2s
  });

  it("does not reconnect after a deliberate close", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    client.close();

    vi.advanceTimersByTime(60_000);
    expect(instances).toHaveLength(1);
  });

  it("does not schedule a second reconnect timer while one is already pending", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onclose?.(new Event("close"));
    instances[0].onclose?.(new Event("close")); // duplicate close event

    vi.advanceTimersByTime(1_000);
    expect(instances).toHaveLength(2);
  });

  it("does not reconnect on a 4000 (superseded) close — reconnecting would just re-supersede forever", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onclose?.({ code: 4000 } as unknown as Event);

    vi.advanceTimersByTime(60_000);
    expect(instances).toHaveLength(1);
  });

  it("ignores a stale socket's close event once a newer connection has replaced it", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws1 = instances[0];
    client.close();
    client.connect(MACHINE_ID);
    const ws2 = instances[1];

    // Simulates the race this guard exists for: ws1's close event reaching
    // the client after it has already moved on to ws2 (real WebSocket close
    // fires asynchronously, e.g. under a mount/cleanup/remount like React
    // StrictMode).
    ws1.onclose?.(new Event("close"));

    expect(instances).toHaveLength(2); // no spurious reconnect from the stale event
    client.send({ type: "launchAck", requestId: "id-1", sessionId: "sess-1" });
    expect(ws2.send).toHaveBeenCalledTimes(1); // still targets the live socket, not null
  });

  it("detaches and closes the previous socket when connect() is called again without an intervening close()", () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws1 = instances[0];
    client.connect(MACHINE_ID); // re-entrant connect, no close() in between

    expect(ws1.close).toHaveBeenCalled();
    expect(instances).toHaveLength(2);
  });
});
