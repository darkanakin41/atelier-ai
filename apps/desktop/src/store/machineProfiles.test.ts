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

const { useMachineProfiles } = await import("./machineProfiles");
import type { MachineProfile } from "@/lib/machineProfiles";
import { emptyConnector, type ConnectorDefinition } from "@/lib/connectors";

const WORKSTATION: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "",
  agents: [{ agentId: "claude", rule: { kind: "latest" } }],
  connectors: [],
};

const PLAYWRIGHT: ConnectorDefinition = { ...emptyConnector(), name: "playwright", command: "npx" };

beforeEach(() => {
  useMachineProfiles.setState({ profiles: [], assignments: {}, autoUpdater: {}, connectors: [] });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("load", () => {
  it("starts empty when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useMachineProfiles.getState().load();
    expect(useMachineProfiles.getState()).toMatchObject({ profiles: [], assignments: {}, autoUpdater: {} });
  });

  it("restores and normalizes saved profiles, assignments and auto-updater owners", async () => {
    const saved: Record<string, unknown> = {
      profiles: [{ id: "p1", name: "Workstation", agents: WORKSTATION.agents }],
      assignments: { local: "p1" },
      autoUpdater: { forge: { "": "atelier" } },
      connectors: [PLAYWRIGHT, { name: "bad name", transport: "stdio", auth: "none" }],
    };
    mockGet.mockImplementation(async (key: string) => saved[key]);
    await useMachineProfiles.getState().load();
    expect(useMachineProfiles.getState()).toMatchObject({
      profiles: [WORKSTATION],
      assignments: { local: "p1" },
      autoUpdater: { forge: { "": "atelier" } },
      connectors: [PLAYWRIGHT],
    });
  });
});

describe("createProfile", () => {
  it("adds an empty profile with a fresh id and persists it", async () => {
    const created = await useMachineProfiles.getState().createProfile("Runner");
    expect(created).toMatchObject({ name: "Runner", description: "", agents: [] });
    expect(created.id).toBeTruthy();
    expect(useMachineProfiles.getState().profiles).toEqual([created]);
    expect(mockSet).toHaveBeenCalledWith("profiles", [created]);
    expect(mockSave).toHaveBeenCalled();
  });
});

describe("saveProfile", () => {
  it("replaces the profile with the same id", async () => {
    useMachineProfiles.setState({ profiles: [WORKSTATION] });
    const edited = { ...WORKSTATION, name: "Laptop" };
    await useMachineProfiles.getState().saveProfile(edited);
    expect(useMachineProfiles.getState().profiles).toEqual([edited]);
    expect(mockSet).toHaveBeenCalledWith("profiles", [edited]);
  });
});

describe("deleteProfile", () => {
  it("removes the profile and unassigns every machine that used it", async () => {
    useMachineProfiles.setState({ profiles: [WORKSTATION], assignments: { local: "p1", forge: "p1", atlas: "p2" } });
    await useMachineProfiles.getState().deleteProfile("p1");
    expect(useMachineProfiles.getState().profiles).toEqual([]);
    expect(useMachineProfiles.getState().assignments).toEqual({ atlas: "p2" });
    expect(mockSet).toHaveBeenCalledWith("assignments", { atlas: "p2" });
  });
});

describe("assign", () => {
  it("assigns and clears a machine's profile", async () => {
    await useMachineProfiles.getState().assign("forge", "p1");
    expect(useMachineProfiles.getState().assignments).toEqual({ forge: "p1" });
    await useMachineProfiles.getState().assign("forge", null);
    expect(useMachineProfiles.getState().assignments).toEqual({});
    expect(mockSet).toHaveBeenLastCalledWith("assignments", {});
  });
});

describe("setAutoUpdaterOwner", () => {
  it("records who turned the updater off per account and forgets it once on again", async () => {
    await useMachineProfiles.getState().setAutoUpdaterOwner("forge", "", "atelier");
    await useMachineProfiles.getState().setAutoUpdaterOwner("forge", "/w", "user");
    expect(useMachineProfiles.getState().autoUpdater).toEqual({ forge: { "": "atelier", "/w": "user" } });
    await useMachineProfiles.getState().setAutoUpdaterOwner("forge", "", null);
    expect(useMachineProfiles.getState().autoUpdater).toEqual({ forge: { "/w": "user" } });
    expect(mockSet).toHaveBeenLastCalledWith("autoUpdater", { forge: { "/w": "user" } });
  });
});

describe("saveConnector", () => {
  it("adds a catalog entry, then replaces the one with the same name", async () => {
    await useMachineProfiles.getState().saveConnector(PLAYWRIGHT);
    const edited = { ...PLAYWRIGHT, args: ["@playwright/mcp@latest"] };
    await useMachineProfiles.getState().saveConnector(edited);
    expect(useMachineProfiles.getState().connectors).toEqual([edited]);
    expect(mockSet).toHaveBeenLastCalledWith("connectors", [edited]);
  });

  it("keeps the catalog unchanged when saving fails, so a retry still adds the connector", async () => {
    mockSave.mockRejectedValueOnce(new Error("disk full"));
    await expect(useMachineProfiles.getState().saveConnector(PLAYWRIGHT)).rejects.toThrow("disk full");
    expect(useMachineProfiles.getState().connectors).toEqual([]);
    await useMachineProfiles.getState().saveConnector(PLAYWRIGHT);
    expect(useMachineProfiles.getState().connectors).toEqual([PLAYWRIGHT]);
  });

  it("keeps both connectors when two saves are in flight at once", async () => {
    const github = { ...emptyConnector(), name: "github", command: "npx" };
    await Promise.all([
      useMachineProfiles.getState().saveConnector(PLAYWRIGHT),
      useMachineProfiles.getState().saveConnector(github),
    ]);
    expect(useMachineProfiles.getState().connectors).toEqual([PLAYWRIGHT, github]);
    expect(mockSet).toHaveBeenLastCalledWith("connectors", [PLAYWRIGHT, github]);
  });

  it("runs the next save after one that failed", async () => {
    mockSave.mockRejectedValueOnce(new Error("disk full"));
    const github = { ...emptyConnector(), name: "github", command: "npx" };
    const results = await Promise.allSettled([
      useMachineProfiles.getState().saveConnector(PLAYWRIGHT),
      useMachineProfiles.getState().saveConnector(github),
    ]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(useMachineProfiles.getState().connectors).toEqual([github]);
  });
});
