import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/store/backend", () => ({
  useBackend: {
    getState: () => ({ url: "http://localhost:3000" }),
  },
}));

type FakeWorkspace = { id: string; agentId: string; folder: string; env?: Record<string, string> };

const mockWorkspacesState = vi.hoisted(() => ({ workspaces: [] as FakeWorkspace[] }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: { getState: () => mockWorkspacesState },
}));

const mockMachineState = vi.hoisted(() => ({ machineId: null as string | null }));
vi.mock("@/store/machine", () => ({
  useMachine: { getState: () => mockMachineState },
}));

const mockBuildCommand = vi.hoisted(() => vi.fn());
vi.mock("./agents", () => ({ buildCommand: mockBuildCommand }));

const mockSpawnSession = vi.hoisted(() => vi.fn());
vi.mock("./spawnSession", () => ({ spawnSession: mockSpawnSession }));

const mockTauriTransport = vi.hoisted(() => ({ write: vi.fn(), resize: vi.fn(), kill: vi.fn() }));
vi.mock("./SessionManager", () => ({ default: mockTauriTransport }));

function flush() {
  return new Promise((r) => setTimeout(r, 0));
}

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

const WORKSPACE_ID = "660e8400-e29b-41d4-a716-446655440001";
const REQUEST_ID = "550e8400-e29b-41d4-a716-446655440000";
const REQUESTING_MACHINE_ID = "770e8400-e29b-41d4-a716-446655440002";
const THIS_MACHINE_ID = "880e8400-e29b-41d4-a716-446655440003";

function launchWorkspaceMessage() {
  return message({
    type: "launchWorkspace",
    requestId: REQUEST_ID,
    workspaceId: WORKSPACE_ID,
    requestingMachineId: REQUESTING_MACHINE_ID,
  });
}

beforeEach(() => {
  instances = [];
  mockWorkspacesState.workspaces = [];
  mockMachineState.machineId = null;
  mockBuildCommand.mockReset().mockReturnValue({ command: "pwsh.exe", args: [], cwd: "/tmp/project" });
  mockSpawnSession.mockReset();
  mockTauriTransport.write.mockReset();
  mockTauriTransport.resize.mockReset();
  mockTauriTransport.kill.mockReset();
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
  it("spawns a session and replies with launchAck when the workspace is found locally", async () => {
    mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
    mockMachineState.machineId = THIS_MACHINE_ID;
    mockSpawnSession.mockResolvedValue({ ptySessionId: "pty-1", sessionId: "backend-session-1", stop: vi.fn() });

    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    ws.onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(mockSpawnSession).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WORKSPACE_ID,
      ownerMachineId: THIS_MACHINE_ID,
      controllerMachineId: REQUESTING_MACHINE_ID,
    }));
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({
      type: "launchAck",
      requestId: REQUEST_ID,
      sessionId: "backend-session-1",
    }));
  });

  it("builds the command from the resolved workspace's agentId/folder", async () => {
    mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "opencode", folder: "/tmp/other" }];
    mockMachineState.machineId = THIS_MACHINE_ID;
    mockSpawnSession.mockResolvedValue({ ptySessionId: "pty-1", sessionId: "backend-session-1", stop: vi.fn() });

    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    instances[0].onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(mockBuildCommand).toHaveBeenCalledWith("opencode", "/tmp/other");
  });

  it("replies with launchError when the workspace isn't found locally", async () => {
    mockMachineState.machineId = THIS_MACHINE_ID;

    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];
    ws.onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(mockSpawnSession).not.toHaveBeenCalled();
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({
      type: "launchError",
      requestId: REQUEST_ID,
      message: "workspace not found on this machine",
    }));
  });

  it("replies with launchError when this machine isn't paired", async () => {
    mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
    mockMachineState.machineId = null;

    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];
    ws.onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(mockSpawnSession).not.toHaveBeenCalled();
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({
      type: "launchError",
      requestId: REQUEST_ID,
      message: "this machine is not paired",
    }));
  });

  it("replies with launchError when spawning fails", async () => {
    mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
    mockMachineState.machineId = THIS_MACHINE_ID;
    mockSpawnSession.mockRejectedValue(new Error("spawn failed"));

    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];
    ws.onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({
      type: "launchError",
      requestId: REQUEST_ID,
      message: "spawn failed",
    }));
  });

  it("calls onLaunch with the workspace and spawned session on success", async () => {
    const workspace = { id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" };
    mockWorkspacesState.workspaces = [workspace];
    mockMachineState.machineId = THIS_MACHINE_ID;
    const spawned = { ptySessionId: "pty-1", sessionId: "backend-session-1", stop: vi.fn() };
    mockSpawnSession.mockResolvedValue(spawned);

    const client = new MachineControlClient();
    client.onLaunch = vi.fn();
    client.connect(MACHINE_ID);
    instances[0].onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(client.onLaunch).toHaveBeenCalledWith(workspace, spawned);
  });

  it("does not call onLaunch when spawning fails", async () => {
    mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
    mockMachineState.machineId = THIS_MACHINE_ID;
    mockSpawnSession.mockRejectedValue(new Error("spawn failed"));

    const client = new MachineControlClient();
    client.onLaunch = vi.fn();
    client.connect(MACHINE_ID);
    instances[0].onmessage?.(launchWorkspaceMessage());
    await flush();

    expect(client.onLaunch).not.toHaveBeenCalled();
  });

  it("does not reply to a writeInput command", async () => {
    const client = new MachineControlClient();
    client.connect(MACHINE_ID);
    const ws = instances[0];

    ws.onmessage?.(message({ type: "writeInput", sessionId: "550e8400-e29b-41d4-a716-446655440000", data: "aGVsbG8=" }));
    await flush();

    expect(ws.send).not.toHaveBeenCalled();
  });

  describe("writeInput", () => {
    const BACKEND_SESSION_ID = "990e8400-e29b-41d4-a716-446655440004";

    it("writes to the local pty mapped to a relay-launched session's backend id", async () => {
      mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
      mockMachineState.machineId = THIS_MACHINE_ID;
      mockSpawnSession.mockResolvedValue({ ptySessionId: "pty-1", sessionId: BACKEND_SESSION_ID, stop: vi.fn() });

      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];
      ws.onmessage?.(launchWorkspaceMessage());
      await flush();

      ws.onmessage?.(message({ type: "writeInput", sessionId: BACKEND_SESSION_ID, data: "ls\n" }));
      await flush();

      expect(mockTauriTransport.write).toHaveBeenCalledWith("pty-1", "ls\n");
    });

    it("does nothing for an unknown sessionId", async () => {
      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];

      ws.onmessage?.(message({ type: "writeInput", sessionId: BACKEND_SESSION_ID, data: "ls\n" }));
      await flush();

      expect(mockTauriTransport.write).not.toHaveBeenCalled();
    });

    it("stops writing to a session after its pty exits", async () => {
      mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
      mockMachineState.machineId = THIS_MACHINE_ID;
      let exitHandler: ((exitCode: number | null) => void) | undefined;
      mockSpawnSession.mockImplementation(async (opts: { onExit?: (exitCode: number | null) => void }) => {
        exitHandler = opts.onExit;
        return { ptySessionId: "pty-1", sessionId: BACKEND_SESSION_ID, stop: vi.fn() };
      });

      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];
      ws.onmessage?.(launchWorkspaceMessage());
      await flush();

      exitHandler?.(0);
      ws.onmessage?.(message({ type: "writeInput", sessionId: BACKEND_SESSION_ID, data: "ls\n" }));
      await flush();

      expect(mockTauriTransport.write).not.toHaveBeenCalled();
    });
  });

  describe("resize", () => {
    const BACKEND_SESSION_ID = "aa0e8400-e29b-41d4-a716-446655440005";

    it("resizes the local pty mapped to a relay-launched session's backend id", async () => {
      mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
      mockMachineState.machineId = THIS_MACHINE_ID;
      mockSpawnSession.mockResolvedValue({ ptySessionId: "pty-1", sessionId: BACKEND_SESSION_ID, stop: vi.fn() });

      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];
      ws.onmessage?.(launchWorkspaceMessage());
      await flush();

      ws.onmessage?.(message({ type: "resize", sessionId: BACKEND_SESSION_ID, rows: 40, cols: 120 }));
      await flush();

      expect(mockTauriTransport.resize).toHaveBeenCalledWith("pty-1", 40, 120);
    });

    it("does nothing for an unknown sessionId", async () => {
      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];

      ws.onmessage?.(message({ type: "resize", sessionId: BACKEND_SESSION_ID, rows: 40, cols: 120 }));
      await flush();

      expect(mockTauriTransport.resize).not.toHaveBeenCalled();
    });

    it("does not reply to a resize command", async () => {
      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];

      ws.onmessage?.(message({ type: "resize", sessionId: BACKEND_SESSION_ID, rows: 40, cols: 120 }));
      await flush();

      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  describe("killSession", () => {
    const BACKEND_SESSION_ID = "bb0e8400-e29b-41d4-a716-446655440006";

    it("kills the local pty mapped to a relay-launched session's backend id", async () => {
      mockWorkspacesState.workspaces = [{ id: WORKSPACE_ID, agentId: "claude", folder: "/tmp/project" }];
      mockMachineState.machineId = THIS_MACHINE_ID;
      mockSpawnSession.mockResolvedValue({ ptySessionId: "pty-1", sessionId: BACKEND_SESSION_ID, stop: vi.fn() });

      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];
      ws.onmessage?.(launchWorkspaceMessage());
      await flush();

      ws.onmessage?.(message({ type: "killSession", sessionId: BACKEND_SESSION_ID }));
      await flush();

      expect(mockTauriTransport.kill).toHaveBeenCalledWith("pty-1");
    });

    it("does nothing for an unknown sessionId", async () => {
      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];

      ws.onmessage?.(message({ type: "killSession", sessionId: BACKEND_SESSION_ID }));
      await flush();

      expect(mockTauriTransport.kill).not.toHaveBeenCalled();
    });

    it("does not reply to a killSession command", async () => {
      const client = new MachineControlClient();
      client.connect(MACHINE_ID);
      const ws = instances[0];

      ws.onmessage?.(message({ type: "killSession", sessionId: BACKEND_SESSION_ID }));
      await flush();

      expect(ws.send).not.toHaveBeenCalled();
    });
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

  it("calls onNotFound and does not reconnect on a 1008 (machine not found) close", () => {
    const client = new MachineControlClient();
    client.onNotFound = vi.fn();
    client.connect(MACHINE_ID);
    instances[0].onclose?.({ code: 1008 } as unknown as Event);

    expect(client.onNotFound).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(instances).toHaveLength(1);
  });

  it("does not fire onNotFound for a deliberate close, even if the close event carries code 1008", () => {
    const client = new MachineControlClient();
    client.onNotFound = vi.fn();
    client.connect(MACHINE_ID);
    client.close();
    instances[0].onclose?.({ code: 1008 } as unknown as Event);

    expect(client.onNotFound).not.toHaveBeenCalled();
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
