import { describe, it, expect, vi, beforeEach } from "vitest";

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

const { useBackend } = await import("./backend");

beforeEach(() => {
  useBackend.setState({
    url: "http://localhost:3000",
    online: false,
    client: useBackend.getState().client,
  });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("useBackend.load", () => {
  it("uses saved URL from config store", async () => {
    mockGet.mockResolvedValue("http://myserver:4000");
    await useBackend.getState().load();
    expect(useBackend.getState().url).toBe("http://myserver:4000");
  });

  it("falls back to default URL when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useBackend.getState().load();
    expect(useBackend.getState().url).toBe("http://localhost:3000");
  });

  it("creates a new client after loading URL", async () => {
    mockGet.mockResolvedValue("http://custom:9000");
    await useBackend.getState().load();
    expect(useBackend.getState().client).toBeDefined();
    expect(typeof useBackend.getState().client.health).toBe("function");
  });

  it("falls back to the default URL when the config store read rejects", async () => {
    mockGet.mockRejectedValue(new Error("disk read failed"));
    await expect(useBackend.getState().load()).resolves.toBeUndefined();
    expect(useBackend.getState().url).toBe("http://localhost:3000");
    expect(useBackend.getState().client).toBeDefined();
  });
});

describe("useBackend.setUrl", () => {
  it("persists the URL and key to config store", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useBackend.getState().setUrl("http://newserver:5000");
    expect(mockSet).toHaveBeenCalledWith("backendUrl", "http://newserver:5000");
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("updates the url state", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    await useBackend.getState().setUrl("http://newserver:5000");
    expect(useBackend.getState().url).toBe("http://newserver:5000");
  });

  it("replaces the client with one targeting the new URL", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    const before = useBackend.getState().client;
    await useBackend.getState().setUrl("http://newserver:5000");
    expect(useBackend.getState().client).not.toBe(before);
  });
});

describe("useBackend.markOnline / markOffline", () => {
  it("markOnline sets online to true", () => {
    useBackend.getState().markOnline();
    expect(useBackend.getState().online).toBe(true);
  });

  it("markOffline sets online to false", () => {
    useBackend.setState({ online: true } as Parameters<typeof useBackend.setState>[0]);
    useBackend.getState().markOffline();
    expect(useBackend.getState().online).toBe(false);
  });
});
