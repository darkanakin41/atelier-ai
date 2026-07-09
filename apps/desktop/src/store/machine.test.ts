import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGet, mockSet, mockSave, mockDelete, mockInvoke } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
  mockDelete: vi.fn(),
  mockInvoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
    delete = mockDelete;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { mockPairMachine } = vi.hoisted(() => ({ mockPairMachine: vi.fn() }));
const mockBackendState = { client: { pairMachine: mockPairMachine } };
vi.mock("@/store/backend", () => ({
  useBackend: { getState: () => mockBackendState },
}));

const { useMachine } = await import("./machine");

beforeEach(() => {
  useMachine.setState({ machineId: null, loaded: false });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockDelete.mockReset();
  mockInvoke.mockReset();
  mockPairMachine.mockReset();
});

describe("useMachine.load", () => {
  it("loads a previously paired machine id from config", async () => {
    mockGet.mockResolvedValue("machine-1");
    await useMachine.getState().load();
    expect(useMachine.getState()).toMatchObject({ machineId: "machine-1", loaded: true });
  });

  it("stays unpaired when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useMachine.getState().load();
    expect(useMachine.getState()).toMatchObject({ machineId: null, loaded: true });
  });

  it("stays unpaired when the config store read rejects", async () => {
    mockGet.mockRejectedValue(new Error("disk read failed"));
    await expect(useMachine.getState().load()).resolves.toBeUndefined();
    expect(useMachine.getState()).toMatchObject({ machineId: null, loaded: true });
  });
});

describe("useMachine.pair", () => {
  it("reads the hostname, pairs via the backend, and persists the result", async () => {
    mockInvoke.mockResolvedValue("darka-laptop");
    mockPairMachine.mockResolvedValue({
      id: "machine-1",
      name: "Work laptop",
      hostname: "darka-laptop",
      pairedAt: "2024-01-01T00:00:00.000Z",
      lastSeenAt: null,
      online: true,
    });
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);

    await useMachine.getState().pair("Work laptop");

    expect(mockInvoke).toHaveBeenCalledWith("get_hostname");
    expect(mockPairMachine).toHaveBeenCalledWith({ name: "Work laptop", hostname: "darka-laptop" });
    expect(mockSet).toHaveBeenCalledWith("machineId", "machine-1");
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(useMachine.getState()).toMatchObject({ machineId: "machine-1" });
  });

  it("rejects and leaves state unpaired when reading the hostname fails", async () => {
    mockInvoke.mockRejectedValue(new Error("tauri command failed"));

    await expect(useMachine.getState().pair("Work laptop")).rejects.toThrow("tauri command failed");

    expect(mockPairMachine).not.toHaveBeenCalled();
    expect(useMachine.getState()).toMatchObject({ machineId: null });
  });

  it("rejects and leaves state unpaired when the backend pairing call fails", async () => {
    mockInvoke.mockResolvedValue("darka-laptop");
    mockPairMachine.mockRejectedValue(new Error("network error"));

    await expect(useMachine.getState().pair("Work laptop")).rejects.toThrow("network error");

    expect(mockSet).not.toHaveBeenCalled();
    expect(useMachine.getState()).toMatchObject({ machineId: null });
  });

  it("rejects and leaves state unpaired when persisting the result fails", async () => {
    mockInvoke.mockResolvedValue("darka-laptop");
    mockPairMachine.mockResolvedValue({
      id: "machine-1",
      name: "Work laptop",
      hostname: "darka-laptop",
      pairedAt: "2024-01-01T00:00:00.000Z",
      lastSeenAt: null,
      online: true,
    });
    mockSet.mockRejectedValue(new Error("disk write failed"));

    await expect(useMachine.getState().pair("Work laptop")).rejects.toThrow("disk write failed");

    expect(useMachine.getState()).toMatchObject({ machineId: null });
  });
});

describe("useMachine.clearPairing", () => {
  it("deletes the persisted key and resets state to unpaired", async () => {
    useMachine.setState({ machineId: "machine-1", loaded: true });
    mockDelete.mockResolvedValue(true);
    mockSave.mockResolvedValue(undefined);

    await useMachine.getState().clearPairing();

    expect(mockDelete).toHaveBeenCalledWith("machineId");
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(useMachine.getState()).toMatchObject({ machineId: null });
  });
});
