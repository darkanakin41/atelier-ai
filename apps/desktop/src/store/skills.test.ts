import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useSkills, skillContentKey } from "./skills";

describe("useSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSkills.setState({ rows: [], status: "idle", error: null, currentKey: null, cache: {}, cacheOrder: [], content: {} });
  });

  it("refresh lists local skills with badge 'local'", async () => {
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    const state = useSkills.getState();
    expect(state.status).toBe("done");
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].badge).toBe("local");
    expect(state.currentKey).toBe("/proj|");
    expect(invoke).toHaveBeenCalledWith("read_local_skills", { folder: "/proj" });
  });

  it("surfaces an error when the local enumeration fails", async () => {
    invoke.mockRejectedValue(new Error("ssh: connect failed"));
    await useSkills.getState().refresh("ws-1", "/proj", "ssh.example.com");
    expect(useSkills.getState().status).toBe("error");
  });

  it("treats a null skills payload as an empty list rather than erroring", async () => {
    invoke.mockResolvedValue(null);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    expect(useSkills.getState().status).toBe("done");
    expect(useSkills.getState().rows).toEqual([]);
  });

  it("refresh uses the remote command when remoteHost is set", async () => {
    invoke.mockResolvedValue([]);
    await useSkills.getState().refresh("ws-1", "/proj", "ssh.example.com");
    expect(invoke).toHaveBeenCalledWith("read_remote_skills", { host: "ssh.example.com", folder: "/proj" });
  });

  it("view fetches on a cold cache, then serves a warm cache without refetching", async () => {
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
    invoke.mockResolvedValue([]);
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);

    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000 + 5 * 60 * 1000 + 1);
    await useSkills.getState().view("ws-1", "/proj", null);
    expect(invoke.mock.calls.filter((c) => c[0] === "read_local_skills")).toHaveLength(2);
  });

  it("a stale background fetch does not clobber the view after switching workspaces", async () => {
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
    invoke.mockResolvedValue([]);
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    await useSkills.getState().view("ws-1", "/proj", null);
    await useSkills.getState().refresh("ws-1", "/proj", null);
    expect(invoke.mock.calls.filter((c) => c[0] === "read_local_skills")).toHaveLength(2);
  });

  it("evicts the least-recently-used cache entry once the cap is exceeded", async () => {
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

  describe("loadContent", () => {
    it("fetches the local skill tree and decodes SKILL.md", async () => {
      const b64 = btoa("# pdf-tools\n\nDo PDF things.");
      invoke.mockResolvedValue([{ relPath: "SKILL.md", content: b64 }]);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      expect(invoke).toHaveBeenCalledWith("read_local_skill_tree", { folder: "/proj", scope: "project", name: "pdf-tools" });
      const key = skillContentKey("pdf-tools", "project", "/proj", null);
      expect(useSkills.getState().content[key]).toMatchObject({ status: "done", markdown: "# pdf-tools\n\nDo PDF things.", error: null });
    });

    it("strips YAML frontmatter from the decoded SKILL.md before storing it", async () => {
      const md = "---\nname: pdf-tools\ndescription: PDF things\n---\n# pdf-tools\n";
      invoke.mockResolvedValue([{ relPath: "SKILL.md", content: btoa(md) }]);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      const key = skillContentKey("pdf-tools", "project", "/proj", null);
      expect(useSkills.getState().content[key].markdown).toBe("# pdf-tools\n");
    });

    it("fetches the remote skill tree when remoteHost is set", async () => {
      invoke.mockResolvedValue([{ relPath: "SKILL.md", content: btoa("hi") }]);
      await useSkills.getState().loadContent("pdf-tools", "user", "/proj", "ssh.example.com");
      expect(invoke).toHaveBeenCalledWith("read_remote_skill_tree", {
        host: "ssh.example.com", folder: "/proj", scope: "user", name: "pdf-tools",
      });
    });

    it("resolves to empty markdown when SKILL.md is missing from the tree", async () => {
      invoke.mockResolvedValue([{ relPath: "reference.md", content: btoa("x") }]);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      const key = skillContentKey("pdf-tools", "project", "/proj", null);
      expect(useSkills.getState().content[key]).toMatchObject({ status: "done", markdown: "", error: null });
    });

    it("treats a null skill-tree payload as an empty tree", async () => {
      invoke.mockResolvedValue(null);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      const key = skillContentKey("pdf-tools", "project", "/proj", null);
      expect(useSkills.getState().content[key]).toMatchObject({ status: "done", markdown: "", error: null });
    });

    it("surfaces an error when the tree fetch fails", async () => {
      invoke.mockRejectedValue(new Error("not found"));
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      const key = skillContentKey("pdf-tools", "project", "/proj", null);
      expect(useSkills.getState().content[key].status).toBe("error");
    });

    it("does not refetch a successful load within the TTL", async () => {
      invoke.mockResolvedValue([{ relPath: "SKILL.md", content: btoa("x") }]);
      vi.spyOn(Date, "now").mockReturnValue(1_000);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("re-fetches a successful load once it's older than the TTL — e.g. after the user edited SKILL.md", async () => {
      invoke.mockResolvedValue([{ relPath: "SKILL.md", content: btoa("x") }]);
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      now.mockReturnValue(1_000 + 5 * 60 * 1000 + 1);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("always retries after a prior error, even within the TTL", async () => {
      invoke.mockRejectedValue(new Error("not found"));
      vi.spyOn(Date, "now").mockReturnValue(1_000);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      await useSkills.getState().loadContent("pdf-tools", "project", "/proj", null);
      expect(invoke).toHaveBeenCalledTimes(2);
    });
  });
});
