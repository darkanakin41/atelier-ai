import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGetMachines } = vi.hoisted(() => ({ mockGetMachines: vi.fn() }));
const mockBackendState = { client: { getMachines: mockGetMachines } };
vi.mock("@/store/backend", () => ({
  useBackend: { getState: () => mockBackendState },
}));

const { useMachines } = await import("./machines");

const MACHINE = {
  id: "machine-1",
  name: "Work laptop",
  hostname: "darka-laptop",
  pairedAt: "2024-01-01T00:00:00.000Z",
  lastSeenAt: null,
  online: true,
};

beforeEach(() => {
  useMachines.setState({ machines: [], loaded: false });
  mockGetMachines.mockReset();
});

describe("useMachines.load", () => {
  it("fetches and caches the machine list", async () => {
    mockGetMachines.mockResolvedValue([MACHINE]);
    await useMachines.getState().load();
    expect(useMachines.getState()).toMatchObject({ machines: [MACHINE], loaded: true });
  });

  it("marks loaded with an empty list when the fetch fails", async () => {
    mockGetMachines.mockRejectedValue(new Error("network error"));
    await expect(useMachines.getState().load()).resolves.toBeUndefined();
    expect(useMachines.getState()).toMatchObject({ machines: [], loaded: true });
  });
});
