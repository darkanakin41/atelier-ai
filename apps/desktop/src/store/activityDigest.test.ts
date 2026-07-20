import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ActivityDigestEntry } from "@atelier/shared";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

const { mockGetActivityDigest } = vi.hoisted(() => ({ mockGetActivityDigest: vi.fn() }));
const DEFAULT_URL = "http://localhost:3000";
const mockBackendState = { url: DEFAULT_URL, client: { getActivityDigest: mockGetActivityDigest } };
vi.mock("@/store/backend", () => ({
  DEFAULT_URL,
  useBackend: { getState: () => mockBackendState },
}));

const { useActivityDigest } = await import("./activityDigest");

const ENTRY: ActivityDigestEntry = {
  sessionId: "00000000-0000-4000-8000-000000000011",
  workspaceId: "00000000-0000-4000-8000-000000000001",
  workspaceName: "atelier-ai",
  machineId: null,
  machineName: null,
  category: "finished",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
  lastEventAt: "2024-01-01T00:59:00.000Z",
};

beforeEach(() => {
  useActivityDigest.setState({ entries: [], dismissed: false });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockGetActivityDigest.mockReset();
  mockBackendState.url = DEFAULT_URL;
});

describe("useActivityDigest.fetch", () => {
  it("does nothing when the backend is unconfigured (still the default URL)", async () => {
    await useActivityDigest.getState().fetch();

    expect(mockGetActivityDigest).not.toHaveBeenCalled();
    expect(useActivityDigest.getState().entries).toEqual([]);
  });

  it("fetches with a persisted last-seen timestamp when one exists", async () => {
    mockBackendState.url = "http://example.com";
    mockGet.mockResolvedValue("2024-06-01T00:00:00.000Z");
    mockGetActivityDigest.mockResolvedValue([ENTRY]);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);

    await useActivityDigest.getState().fetch();

    expect(mockGetActivityDigest).toHaveBeenCalledWith("2024-06-01T00:00:00.000Z");
    expect(useActivityDigest.getState().entries).toEqual([ENTRY]);
    expect(useActivityDigest.getState().dismissed).toBe(false);
  });

  it("falls back to a default lookback window when no last-seen timestamp is persisted", async () => {
    mockBackendState.url = "http://example.com";
    mockGet.mockResolvedValue(null);
    mockGetActivityDigest.mockResolvedValue([]);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);

    await useActivityDigest.getState().fetch();

    const sinceArg = mockGetActivityDigest.mock.calls[0][0] as string;
    expect(new Date(sinceArg).getTime()).toBeLessThan(Date.now());
    expect(new Date(sinceArg).getTime()).toBeGreaterThan(Date.now() - 25 * 60 * 60 * 1000);
  });

  it("persists a fresh last-seen timestamp after a successful fetch", async () => {
    mockBackendState.url = "http://example.com";
    mockGet.mockResolvedValue(null);
    mockGetActivityDigest.mockResolvedValue([]);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);

    await useActivityDigest.getState().fetch();

    expect(mockSet).toHaveBeenCalledWith("activityLastSeenAt", expect.any(String));
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("treats a rejected config read as no persisted last-seen timestamp", async () => {
    mockBackendState.url = "http://example.com";
    mockGet.mockRejectedValue(new Error("disk read failed"));
    mockGetActivityDigest.mockResolvedValue([]);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);

    await expect(useActivityDigest.getState().fetch()).resolves.toBeUndefined();
    expect(mockGetActivityDigest).toHaveBeenCalled();
  });

  it("leaves entries and the persisted timestamp untouched when the backend request fails", async () => {
    mockBackendState.url = "http://example.com";
    mockGet.mockResolvedValue("2024-06-01T00:00:00.000Z");
    mockGetActivityDigest.mockRejectedValue(new Error("network error"));

    await expect(useActivityDigest.getState().fetch()).resolves.toBeUndefined();

    expect(useActivityDigest.getState().entries).toEqual([]);
    expect(mockSet).not.toHaveBeenCalled();
  });
});

describe("useActivityDigest.dismiss", () => {
  it("marks the digest dismissed without clearing entries", () => {
    useActivityDigest.setState({ entries: [ENTRY], dismissed: false });

    useActivityDigest.getState().dismiss();

    expect(useActivityDigest.getState()).toMatchObject({ entries: [ENTRY], dismissed: true });
  });
});
