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
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: Event) => void) | null = null;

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

  it("passes ownerMachineId/controllerMachineId through to createSession when given", async () => {
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID, "machine-a", "machine-b");
    expect(mockClient.createSession).toHaveBeenCalledWith({
      id: SESSION_ID,
      workspaceId: WORKSPACE_ID,
      ownerMachineId: "machine-a",
      controllerMachineId: "machine-b",
    });
  });

  it("exposes sessionId as a public readonly field", () => {
    const streamer = new PtyStreamer(SESSION_ID);
    expect(streamer.sessionId).toBe(SESSION_ID);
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

describe("localStreamSessionIds", () => {
  it("adds the id on start and removes it on close", async () => {
    const { PtyStreamer, localStreamSessionIds } = await import("./ptyStreaming");
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    expect(localStreamSessionIds.has(SESSION_ID)).toBe(true);

    await streamer.close(0);
    expect(localStreamSessionIds.has(SESSION_ID)).toBe(false);
  });
});

describe("PtyWatcher.connect", () => {
  it("resolves once the socket opens", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await expect(watcher.connect(SESSION_ID, () => {})).resolves.toBeUndefined();
  });

  it("invokes onMessage with each raw frame received", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    const onMessage = vi.fn();
    await watcher.connect(SESSION_ID, onMessage);

    lastWs!.onmessage?.({ data: '{"type":"closed"}' } as MessageEvent);

    expect(onMessage).toHaveBeenCalledWith('{"type":"closed"}');
  });

  it("connects without a machineId query param when none is given", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {});

    expect(lastWs!.url).toBe(`ws://localhost:3000/sessions/${SESSION_ID}/watch`);
  });

  it("includes a machineId query param when given", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {}, undefined, "machine-1");

    expect(lastWs!.url).toBe(`ws://localhost:3000/sessions/${SESSION_ID}/watch?machineId=machine-1`);
  });
});

describe("PtyWatcher.sendInput", () => {
  it("sends an input frame when the socket is open", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {});

    watcher.sendInput("ls\n");

    expect(lastWs!.send).toHaveBeenCalledWith(JSON.stringify({ type: "input", data: "ls\n" }));
  });

  it("does not send when the socket is not open", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {});
    lastWs!.readyState = MockWebSocket.CLOSED;

    watcher.sendInput("ls\n");

    expect(lastWs!.send).not.toHaveBeenCalled();
  });
});

describe("PtyWatcher.connect failure", () => {
  it("rejects when the socket errors before opening", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    class ErrorWs {
      static OPEN = 1;
      static CLOSED = 3;
      onopen: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: ((e: Event) => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      readyState = 3;
      constructor() {
        lastWs = this as unknown as MockWebSocket;
        setTimeout(() => this.onerror?.(new Event("error")), 0);
      }
    }
    vi.stubGlobal("WebSocket", Object.assign(ErrorWs, { OPEN: 1, CLOSED: 3 }));
    const watcher = new PtyWatcher();
    await expect(watcher.connect(SESSION_ID, () => {})).rejects.toThrow("ws error");
    vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));
  });
});

describe("PtyWatcher.close before open", () => {
  it("closes the in-flight socket when close() is called before onopen fires", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    // Do not auto-fire onopen; drive it manually.
    class ManualWs {
      static OPEN = 1;
      static CLOSED = 3;
      readonly url: string;
      readyState = 1;
      send = vi.fn();
      close = vi.fn();
      onopen: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: ((e: Event) => void) | null = null;
      constructor(url: string) {
        this.url = url;
        lastWs = this as unknown as MockWebSocket;
      }
    }
    vi.stubGlobal("WebSocket", Object.assign(ManualWs, { OPEN: 1, CLOSED: 3 }));

    const watcher = new PtyWatcher();
    watcher.connect(SESSION_ID, () => {});
    const ws = lastWs!;
    watcher.close();
    // Socket is told to close immediately, even though onopen never fired.
    expect(ws.close).toHaveBeenCalledTimes(1);

    // If onopen fires late, the just-opened socket is closed again rather than left open.
    ws.onopen?.(new Event("open"));
    expect(ws.close).toHaveBeenCalledTimes(2);

    vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));
  });
});

describe("PtyWatcher.close before open — timeout", () => {
  it("clears the connect timeout so a late close() does not reject with ws timeout", async () => {
    vi.useFakeTimers();
    const { PtyWatcher } = await import("./ptyStreaming");
    class ManualWs {
      static OPEN = 1;
      static CLOSED = 3;
      readonly url: string;
      readyState = 1;
      send = vi.fn();
      close = vi.fn();
      onopen: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: ((e: Event) => void) | null = null;
      constructor(url: string) {
        this.url = url;
        lastWs = this as unknown as MockWebSocket;
      }
    }
    vi.stubGlobal("WebSocket", Object.assign(ManualWs, { OPEN: 1, CLOSED: 3 }));

    const watcher = new PtyWatcher();
    const connectPromise = watcher.connect(SESSION_ID, () => {});
    let settled: "resolved" | "rejected" | null = null;
    connectPromise.then(
      () => {
        settled = "resolved";
      },
      () => {
        settled = "rejected";
      },
    );

    watcher.close();

    // Advance well past the original 5s timeout window.
    await vi.advanceTimersByTimeAsync(6000);

    expect(settled).toBeNull();

    vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));
    vi.useRealTimers();
  });
});

describe("PtyWatcher.close", () => {
  it("closes the underlying socket", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {});
    watcher.close();
    expect(lastWs!.close).toHaveBeenCalled();
  });

  it("does not invoke onClose when the close was deliberate", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(SESSION_ID, () => {}, onClose);

    watcher.close();
    lastWs!.onclose?.(new Event("close"));

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("PtyWatcher unexpected close", () => {
  it("invokes onClose when the socket closes without close() being called", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(SESSION_ID, () => {}, onClose);

    lastWs!.onclose?.(new Event("close"));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("toBase64", () => {
  it("encodes bytes losslessly for a buffer larger than the chunk size", async () => {
    const { toBase64, fromBase64 } = await import("./ptyStreaming");
    const original = new Uint8Array(70000);
    for (let i = 0; i < original.length; i++) original[i] = i % 256;
    const encoded = toBase64(original);
    expect(Array.from(fromBase64(encoded))).toEqual(Array.from(original));
  });

  it("encodes an empty buffer as an empty string", async () => {
    const { toBase64 } = await import("./ptyStreaming");
    expect(toBase64(new Uint8Array())).toBe("");
  });
});

describe("fromBase64", () => {
  it("round-trips through btoa", async () => {
    const { fromBase64 } = await import("./ptyStreaming");
    const original = new TextEncoder().encode("hello pty");
    const b64 = btoa(String.fromCharCode(...original));
    // Compare via Array.from — TextEncoder's Uint8Array is a different realm
    // than jsdom's global Uint8Array under vitest, so toEqual on the typed
    // arrays directly reports a false mismatch despite identical bytes.
    expect(Array.from(fromBase64(b64))).toEqual(Array.from(original));
  });
});
