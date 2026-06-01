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
    useSkills.setState({ rows: [], status: "idle", error: null, loadedKey: null, serverAvailable: true });
  });

  it("refresh merges server + local lists", async () => {
    client.getSkills.mockResolvedValue([{ name: "a", description: "A", contentHash: "h1" }]);
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    const rows = useSkills.getState().rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].badge).toBe("installed");
    expect(invoke).toHaveBeenCalledWith("read_local_skills", { folder: "/proj" });
    expect(useSkills.getState().loadedKey).toBe("/proj|");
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
    expect(state.loadedKey).toBe("/proj|");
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
