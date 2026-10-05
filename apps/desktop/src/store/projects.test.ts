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

const { useProjects } = await import("./projects");

beforeEach(() => {
  useProjects.setState({ projects: [], loaded: false });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockSet.mockResolvedValue(undefined);
  mockSave.mockResolvedValue(undefined);
});

describe("useProjects.load", () => {
  it("defaults to an empty list when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useProjects.getState().load();
    expect(useProjects.getState().projects).toEqual([]);
    expect(useProjects.getState().loaded).toBe(true);
  });

  it("restores persisted projects", async () => {
    const saved = [{ id: "p1", name: "Atelier", folders: ["/repo"], defaultAgentId: "claude", createdAt: 0 }];
    mockGet.mockResolvedValue(saved);
    await useProjects.getState().load();
    expect(useProjects.getState().projects).toEqual(saved);
  });
});

describe("useProjects.create", () => {
  it("creates a project with the given fields and an empty folder list by default", async () => {
    const id = await useProjects.getState().create({ name: "Atelier", defaultAgentId: "claude" });
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project).toMatchObject({ name: "Atelier", folders: [], defaultAgentId: "claude", host: undefined });
  });

  it("trims the name", async () => {
    const id = await useProjects.getState().create({ name: "  Atelier  ", defaultAgentId: "claude" });
    expect(useProjects.getState().projects.find((p) => p.id === id)?.name).toBe("Atelier");
  });

  it("persists to the store", async () => {
    await useProjects.getState().create({ name: "Atelier", defaultAgentId: "claude" });
    expect(mockSet).toHaveBeenCalledWith("projects", useProjects.getState().projects);
    expect(mockSave).toHaveBeenCalled();
  });

  it("accepts host and folders", async () => {
    const id = await useProjects.getState().create({
      name: "Remote",
      host: "myhost",
      folders: ["/srv/app"],
      defaultAgentId: "opencode",
    });
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project?.host).toBe("myhost");
    expect(project?.folders).toEqual(["/srv/app"]);
  });

  it("rolls the project back out of state and rethrows when persisting fails", async () => {
    mockSave.mockRejectedValueOnce(new Error("disk full"));
    await expect(useProjects.getState().create({ name: "Atelier", defaultAgentId: "claude" })).rejects.toThrow(
      "disk full",
    );
    expect(useProjects.getState().projects).toEqual([]);
    expect(mockSet).toHaveBeenLastCalledWith("projects", []);
  });
});

describe("useProjects.rename", () => {
  it("renames the matching project", async () => {
    const id = await useProjects.getState().create({ name: "Old", defaultAgentId: "claude" });
    await useProjects.getState().rename(id, "New");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.name).toBe("New");
  });

  it("trims whitespace", async () => {
    const id = await useProjects.getState().create({ name: "Old", defaultAgentId: "claude" });
    await useProjects.getState().rename(id, "  New  ");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.name).toBe("New");
  });

  it("no-ops on an empty/whitespace-only name", async () => {
    const id = await useProjects.getState().create({ name: "Old", defaultAgentId: "claude" });
    await useProjects.getState().rename(id, "   ");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.name).toBe("Old");
  });

  it("leaves other projects untouched", async () => {
    const id1 = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    const id2 = await useProjects.getState().create({ name: "B", defaultAgentId: "claude" });
    await useProjects.getState().rename(id1, "A2");
    expect(useProjects.getState().projects.find((p) => p.id === id2)?.name).toBe("B");
  });
});

describe("useProjects.update", () => {
  it("patches host and defaultAgentId", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    await useProjects.getState().update(id, { host: "myhost", defaultAgentId: "opencode" });
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project?.host).toBe("myhost");
    expect(project?.defaultAgentId).toBe("opencode");
  });

  it("patches env and launchDefaults", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    await useProjects.getState().update(id, {
      env: { NODE_ENV: "test" },
      launchDefaults: { planMode: true },
    });
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project?.env).toEqual({ NODE_ENV: "test" });
    expect(project?.launchDefaults).toEqual({ planMode: true });
  });

  it("has no env/launchDefaults by default", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project?.env).toBeUndefined();
    expect(project?.launchDefaults).toBeUndefined();
  });
});

describe("useProjects.addFolder / removeFolder", () => {
  it("adds a folder", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    await useProjects.getState().addFolder(id, "/repo/frontend");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.folders).toEqual(["/repo/frontend"]);
  });

  it("does not add a duplicate folder", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude", folders: ["/repo"] });
    await useProjects.getState().addFolder(id, "/repo");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.folders).toEqual(["/repo"]);
  });

  it("removes a folder", async () => {
    const id = await useProjects.getState().create({
      name: "A",
      defaultAgentId: "claude",
      folders: ["/repo/a", "/repo/b"],
    });
    await useProjects.getState().removeFolder(id, "/repo/a");
    expect(useProjects.getState().projects.find((p) => p.id === id)?.folders).toEqual(["/repo/b"]);
  });
});

describe("useProjects.remove", () => {
  it("removes the matching project", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    await useProjects.getState().remove(id);
    expect(useProjects.getState().projects.find((p) => p.id === id)).toBeUndefined();
  });

  it("leaves other projects untouched", async () => {
    const id1 = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    const id2 = await useProjects.getState().create({ name: "B", defaultAgentId: "claude" });
    await useProjects.getState().remove(id1);
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual([id2]);
  });

  it("rolls back state and rethrows when persistence fails", async () => {
    const id = await useProjects.getState().create({ name: "A", defaultAgentId: "claude" });
    const beforeRemove = useProjects.getState().projects;
    mockSet.mockRejectedValueOnce(new Error("disk full"));
    await expect(useProjects.getState().remove(id)).rejects.toThrow("disk full");
    expect(useProjects.getState().projects).toEqual(beforeRemove);
    // Re-syncs the LazyStore's cache too, so a later save() from another
    // action can't silently persist the failed removal.
    expect(mockSet).toHaveBeenLastCalledWith("projects", beforeRemove);
  });
});
