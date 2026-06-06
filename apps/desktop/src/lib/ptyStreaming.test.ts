import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockClient } = vi.hoisted(() => ({
  mockClient: {
    createSession: vi.fn(),
    closeSession: vi.fn(),
  },
}));

vi.mock("@/store/backend", () => ({
  useBackend: {
    getState: () => ({
      client: mockClient,
      url: "http://localhost:3000",
    }),
  },
}));

// Mock WebSocket — track the last created instance so tests can inspect it
let lastWs: MockWebSocket | null = null;

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readonly url: string;
  readyState = MockWebSocket.OPEN;
  send = vi.fn();
  close = vi.fn();
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    lastWs = this;
    // Auto-resolve onopen asynchronously so PtyStreamer.connect resolves
    setTimeout(() => this.onopen?.(new Event("open")), 0);
  }
}

vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));

const { PtyStreamer } = await import("./ptyStreaming");

const SESSION_ID = "11111111-1111-1111-1111-111111111111";
const WORKSPACE_ID = "22222222-2222-2222-2222-222222222222";

beforeEach(() => {
  mockClient.createSession.mockReset().mockResolvedValue({});
  mockClient.closeSession.mockReset().mockResolvedValue({});
  lastWs = null;
});

describe("PtyStreamer.start", () => {
  it("creates a backend session with the correct ids", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    expect(mockClient.createSession).toHaveBeenCalledWith({
      id: SESSION_ID,
      workspaceId: WORKSPACE_ID,
    });
  });

  it("opens a WebSocket to the correct URL", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    expect(lastWs).not.toBeNull();
    expect(lastWs!.url).toBe(`ws://localhost:3000/sessions/${SESSION_ID}/stream`);
  });

  it("silently ignores backend errors (best-effort)", async () => {
    mockClient.createSession.mockRejectedValue(new Error("backend down"));
    const streamer = new PtyStreamer(SESSION_ID);
    await expect(streamer.start(WORKSPACE_ID)).resolves.toBeUndefined();
  });

  it("silently swallows WebSocket onerror (best-effort)", async () => {
    class ErrorWs {
      static OPEN = 1;
      static CLOSED = 3;
      onopen: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      readyState = 3;
      constructor() {
        lastWs = this as unknown as MockWebSocket;
        setTimeout(() => this.onerror?.(new Event("error")), 0);
      }
    }
    vi.stubGlobal("WebSocket", Object.assign(ErrorWs, { OPEN: 1, CLOSED: 3 }));
    const streamer = new PtyStreamer(SESSION_ID);
    await expect(streamer.start(WORKSPACE_ID)).resolves.toBeUndefined();
    vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));
  });
});

describe("PtyStreamer.forward", () => {
  it("sends a JSON message with ts and base64 of the raw bytes", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);

    streamer.forward(new Uint8Array([104, 101, 108, 108, 111])); // "hello"

    const ws = lastWs!;
    expect(ws.send).toHaveBeenCalledTimes(1);
    const msg = JSON.parse((ws.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string);
    expect(typeof msg.ts).toBe("number");
    expect(typeof msg.data).toBe("string");
    // base64 of "hello"
    expect(atob(msg.data as string)).toBe("hello");
  });

  it("base64-encodes raw bytes losslessly, including non-UTF-8 sequences", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);

    // A lone continuation byte (0x9d) — invalid UTF-8 that lossy decoding would mangle.
    streamer.forward(new Uint8Array([0xe2, 0x9d, 0xaf]));

    const ws = lastWs!;
    const msg = JSON.parse((ws.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string);
    const decoded = Uint8Array.from(atob(msg.data as string), (c) => c.charCodeAt(0));
    expect(Array.from(decoded)).toEqual([0xe2, 0x9d, 0xaf]);
  });

  it("is a no-op when start() was never called (ws is null)", () => {
    const streamer = new PtyStreamer(SESSION_ID);
    expect(() => streamer.forward(new Uint8Array([1]))).not.toThrow();
  });
});

describe("PtyStreamer.close", () => {
  it("patches the backend session with the exit code", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    await streamer.close(0);
    expect(mockClient.closeSession).toHaveBeenCalledWith(SESSION_ID, 0);
  });

  it("closes the WebSocket", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    const ws = lastWs!;
    await streamer.close(1);
    expect(ws.close).toHaveBeenCalledTimes(1);
  });

  it("is idempotent — second call is a no-op", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    await streamer.close(0);
    await streamer.close(0);
    expect(mockClient.closeSession).toHaveBeenCalledTimes(1);
  });

  it("works even when start was never called (best-effort cleanup)", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await expect(streamer.close(null)).resolves.toBeUndefined();
  });

  it("silently ignores backend errors on close", async () => {
    mockClient.closeSession.mockRejectedValue(new Error("network error"));
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    await expect(streamer.close(0)).resolves.toBeUndefined();
  });
});
