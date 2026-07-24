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

const { useSshHosts } = await import("./sshHosts");

beforeEach(() => {
  useSshHosts.setState({ hosts: [] });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("useSshHosts.load", () => {
  it("defaults to an empty list when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSshHosts.getState().load();
    expect(useSshHosts.getState().hosts).toEqual([]);
  });

  it("restores a persisted list", async () => {
    mockGet.mockResolvedValue([{ alias: "prod", hostname: "10.0.0.1" }]);
    await useSshHosts.getState().load();
    expect(useSshHosts.getState().hosts).toEqual([{ alias: "prod", hostname: "10.0.0.1" }]);
  });
});

describe("useSshHosts.addHost", () => {
  it("appends and persists the full list", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().addHost({ alias: "lab", hostname: "10.0.0.2" });
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(mockSet).toHaveBeenCalledWith("hosts", [
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(mockSave).toHaveBeenCalledOnce();
  });
});

describe("useSshHosts.updateHost", () => {
  it("patches only the matching alias", async () => {
    useSshHosts.setState({
      hosts: [
        { alias: "prod", hostname: "10.0.0.1" },
        { alias: "lab", hostname: "10.0.0.2" },
      ],
    });
    await useSshHosts.getState().updateHost("lab", { hostname: "10.0.0.9" });
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.9" },
    ]);
  });
});

describe("useSshHosts.removeHost", () => {
  it("filters out the matching alias", async () => {
    useSshHosts.setState({
      hosts: [
        { alias: "prod", hostname: "10.0.0.1" },
        { alias: "lab", hostname: "10.0.0.2" },
      ],
    });
    await useSshHosts.getState().removeHost("prod");
    expect(useSshHosts.getState().hosts).toEqual([{ alias: "lab", hostname: "10.0.0.2" }]);
    expect(mockSet).toHaveBeenCalledWith("hosts", [{ alias: "lab", hostname: "10.0.0.2" }]);
  });
});

describe("useSshHosts.importHosts", () => {
  it("adds only hosts not already registered", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().importHosts([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
  });

  it("is a no-op (no persist call) when every host is already registered", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().importHosts([{ alias: "prod", hostname: "10.0.0.1" }]);
    expect(mockSet).not.toHaveBeenCalled();
  });
});
