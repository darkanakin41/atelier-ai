import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const client = vi.hoisted(() => ({
  getSkills: vi.fn(),
  getSkill: vi.fn(),
  createSkill: vi.fn(),
}));
vi.mock("@/store/backend", () => ({
  useBackend: { getState: () => ({ client }) },
}));

import { useSkills } from "./skills";

describe("useSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSkills.setState({ rows: [], status: "idle", error: null, currentKey: null, serverAvailable: true, cache: {}, cacheOrder: [] });
  });

  it("refresh merges server + local lists", async () => {
    client.getSkills.mockResolvedValue([{ name: "a", description: "A", contentHash: "h1" }]);
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    const rows = useSkills.getState().rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].badge).toBe("installed");
    expect(invoke).toHaveBeenCalledWith("read_local_skills", { folder: "/proj" });
    expect(useSkills.getState().currentKey).toBe("/proj|");
    expect(useSkills.getState().serverAvailable).toBe(true);
  });

  it("shows local skills (badge 'local') when the backend is unavailable", async () => {
    client.getSkills.mockRejectedValue(new Error("ECONNREFUSED"));
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    const state = useSkills.getState();
    expect(state.status).toBe("done");
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].badge).toBe("local");
    expect(state.currentKey).toBe("/proj|");
    expect(state.serverAvailable).toBe(false);
  });

  it("surfaces an error when the local enumeration fails", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockRejectedValue(new Error("ssh: connect failed"));
    await useSkills.getState().refresh("ws-1", "/proj", "ssh.example.com");
    expect(useSkills.getState().status).toBe("error");
  });

  it("refresh uses the remote command when remoteHost is set", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    await useSkills.getState().refresh("ws-1", "/proj", "ssh.example.com");
    expect(invoke).toHaveBeenCalledWith("read_remote_skills", { host: "ssh.example.com", folder: "/proj" });
  });

  it("view fetches on a cold cache, then serves a warm cache without refetching", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useSkills.getState().rows).toHaveLength(1);

    // Switch away and back within the TTL — the cached entry is served, no refetch.
    now.mockReturnValue(1_000 + 60_000);
    await useSkills.getState().view("ws-2", "/other", null);
    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke).toHaveBeenCalledWith("read_local_skills", { folder: "/proj" });
    expect(invoke.mock.calls.filter((c) => c[1]?.folder === "/proj")).toHaveLength(1);
    expect(useSkills.getState().status).toBe("done");
  });

  it("view revalidates in the background once the entry is older than the TTL", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000 + 5 * 60 * 1000 + 1);
    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke.mock.calls.filter((c) => c[0] === "read_local_skills")).toHaveLength(2);
  });

  it("a stale background fetch does not clobber the view after switching workspaces", async () => {
    client.getSkills.mockResolvedValue([]);
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    // Seed /proj warm.
    invoke.mockResolvedValue([]);
    await useSkills.getState().view("ws-1", "/proj", null);

    // /proj is now stale; its background fetch hangs, while /other resolves fast.
    now.mockReturnValue(1_000 + 5 * 60 * 1000 + 1);
    let resolveProj!: (v: unknown) => void;
    invoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
      if (cmd === "read_local_skills" && args?.folder === "/proj") return new Promise((res) => { resolveProj = res; });
      if (cmd === "read_local_skills" && args?.folder === "/other")
        return Promise.resolve([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
      return Promise.resolve([]);
    });

    // Revisiting stale /proj kicks off a hanging background fetch.
    const p = useSkills.getState().view("ws-1", "/proj", null);
    // User switches to /other (cold) before the /proj fetch resolves.
    await useSkills.getState().view("ws-2", "/other", null);
    expect(useSkills.getState().currentKey).toBe("/other|");
    resolveProj([{ name: "z", scope: "user", description: "Z", hash: "hz" }]);
    await p;
    // View still reflects /other, not the late /proj result.
    expect(useSkills.getState().currentKey).toBe("/other|");
    expect(useSkills.getState().rows.map((r) => r.name)).toEqual(["a"]);
    // But the /proj cache entry was updated for next time.
    expect(useSkills.getState().cache["/proj|"].rows.map((r) => r.name)).toEqual(["z"]);
  });

  it("refresh bypasses the cache and refetches", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    await useSkills.getState().view("ws-1", "/proj", null);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    expect(invoke.mock.calls.filter((c) => c[0] === "read_local_skills")).toHaveLength(2);
  });

  it("install pulls the tree from the server and writes it locally, then refreshes", async () => {
    client.getSkill.mockResolvedValue({ name: "a", files: [{ relPath: "SKILL.md", content: "aGk=" }] });
    client.getSkills.mockResolvedValue([{ name: "a", description: "A", contentHash: "h1" }]);
    invoke.mockResolvedValue([]);
    await useSkills.getState().install("a", "user", "/proj", null);
    expect(client.getSkill).toHaveBeenCalledWith("a");
    expect(invoke).toHaveBeenCalledWith("write_local_skill_tree", {
      folder: "/proj", scope: "user", name: "a",
      files: [{ relPath: "SKILL.md", content: "aGk=" }],
    });
  });

  it("evicts the least-recently-used cache entry once the cap is exceeded", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    for (let i = 0; i < 17; i++) {
      await useSkills.getState().view("ws", `/proj-${i}`, null);
    }
    const cache = useSkills.getState().cache;
    expect(Object.keys(cache)).toHaveLength(16);
    expect(cache["/proj-0|"]).toBeUndefined();
    expect(cache["/proj-16|"]).toBeDefined();
  });

  it("revisiting a cached entry keeps it from being evicted as the LRU", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    await useSkills.getState().view("ws", "/proj-0", null);
    for (let i = 1; i < 16; i++) {
      await useSkills.getState().view("ws", `/proj-${i}`, null);
    }
    // Re-view /proj-0 so it's no longer the least-recently-used.
    await useSkills.getState().view("ws", "/proj-0", null);
    await useSkills.getState().view("ws", "/proj-16", null);
    const cache = useSkills.getState().cache;
    expect(cache["/proj-0|"]).toBeDefined();
    expect(cache["/proj-1|"]).toBeUndefined();
  });

  it("upload reads the local tree and POSTs it to the server", async () => {
    invoke.mockResolvedValueOnce([{ relPath: "SKILL.md", content: "aGk=" }]);
    client.createSkill.mockResolvedValue({ name: "a" });
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    await useSkills.getState().upload("a", "user", "/proj", "Desc", null);
    expect(invoke).toHaveBeenCalledWith("read_local_skill_tree", { folder: "/proj", scope: "user", name: "a" });
    expect(client.createSkill).toHaveBeenCalledWith({
      name: "a", description: "Desc", files: [{ relPath: "SKILL.md", content: "aGk=" }],
    });
  });
});
