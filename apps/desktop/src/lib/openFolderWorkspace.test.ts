import { describe, it, expect, vi, beforeEach } from "vitest";

const openDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));

const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn(() => Promise.resolve("p1")));
vi.mock("@/store/workspaces", () => ({
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

const mockAddFolder = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const projectsState = vi.hoisted(() => ({ projects: [] as { id: string; folders: string[] }[] }));
vi.mock("@/store/projects", () => ({
  useProjects: { getState: () => ({ addFolder: mockAddFolder, projects: projectsState.projects }) },
}));

const mockCreateGitWorktree = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/lib/gitWorktrees", () => ({ createGitWorktree: mockCreateGitWorktree }));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import {
  openFolderAsWorkspace,
  openFoldersAsWorkspaces,
  openPickedFolderAsWorkspace,
  launchRemoteFolderAsWorkspace,
  OpenFoldersError,
  createWorktreeWorkspace,
  createWorkspaceFromDraft,
} from "./openFolderWorkspace";

describe("openFolderAsWorkspace", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("new-id"));

  beforeEach(() => {
    openDialog.mockReset();
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p1");
    mockAddFolder.mockReset().mockResolvedValue(undefined);
    createWorkspace.mockReset().mockResolvedValue("new-id");
  });

  it("returns undefined and creates nothing when the picker is cancelled", async () => {
    openDialog.mockResolvedValue(null);
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(id).toBeUndefined();
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("finds-or-creates the project and creates a workspace named after the folder", async () => {
    openDialog.mockResolvedValue("/home/me/my-app");
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/home/me/my-app", "claude");
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "my-app",
      folder: "/home/me/my-app",
      agentId: "claude",
      projectId: "p1",
    });
    expect(id).toBe("new-id");
  });

  it("ignores a multi-select array result from the dialog", async () => {
    openDialog.mockResolvedValue(["/a", "/b"]);
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(id).toBeUndefined();
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});

describe("openFoldersAsWorkspaces", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("new-id"));

  beforeEach(() => {
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p1");
    mockAddFolder.mockReset().mockResolvedValue(undefined);
    createWorkspace.mockReset();
    let n = 0;
    createWorkspace.mockImplementation(() => Promise.resolve(`ws-${++n}`));
  });

  it("finds-or-creates a project from the first folder and creates one workspace for it", async () => {
    const ids = await openFoldersAsWorkspaces(["/home/me/app"], "claude", createWorkspace);
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/home/me/app", "claude");
    expect(mockAddFolder).not.toHaveBeenCalled();
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "app",
      folder: "/home/me/app",
      agentId: "claude",
      projectId: "p1",
    });
    expect(ids).toEqual(["ws-1"]);
  });

  it("puts every dropped folder in the same project, not one project per folder", async () => {
    const ids = await openFoldersAsWorkspaces(["/root/a", "/root/b", "/root/c"], "claude", createWorkspace);

    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledTimes(1);
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/root/a", "claude");
    expect(mockAddFolder).toHaveBeenCalledWith("p1", "/root/b");
    expect(mockAddFolder).toHaveBeenCalledWith("p1", "/root/c");
    expect(createWorkspace).toHaveBeenCalledTimes(3);
    expect(createWorkspace).toHaveBeenNthCalledWith(1, { name: "a", folder: "/root/a", agentId: "claude", projectId: "p1" });
    expect(createWorkspace).toHaveBeenNthCalledWith(2, { name: "b", folder: "/root/b", agentId: "claude", projectId: "p1" });
    expect(createWorkspace).toHaveBeenNthCalledWith(3, { name: "c", folder: "/root/c", agentId: "claude", projectId: "p1" });
    expect(ids).toEqual(["ws-1", "ws-2", "ws-3"]);
  });

  it("returns an empty array without touching the project or creating anything", async () => {
    const ids = await openFoldersAsWorkspaces([], "claude", createWorkspace);
    expect(ids).toEqual([]);
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("throws OpenFoldersError carrying the ids already created when a later creation fails", async () => {
    createWorkspace.mockReset();
    createWorkspace.mockResolvedValueOnce("ws-1").mockRejectedValueOnce(new Error("disk full"));

    const err = await openFoldersAsWorkspaces(["/root/a", "/root/b"], "claude", createWorkspace).catch((e) => e);

    expect(err).toBeInstanceOf(OpenFoldersError);
    expect((err as InstanceType<typeof OpenFoldersError>).createdIds).toEqual(["ws-1"]);
  });

  it("throws OpenFoldersError with no created ids when finding/creating the project itself fails", async () => {
    mockFindOrCreateProjectByFolder.mockReset().mockRejectedValue(new Error("store unavailable"));

    const err = await openFoldersAsWorkspaces(["/root/a"], "claude", createWorkspace).catch((e) => e);

    expect(err).toBeInstanceOf(OpenFoldersError);
    expect((err as InstanceType<typeof OpenFoldersError>).createdIds).toEqual([]);
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("throws OpenFoldersError with no created ids when addFolder fails partway through the remaining folders", async () => {
    const reason = new Error("store unavailable");
    mockAddFolder.mockReset().mockRejectedValue(reason);

    const err = await openFoldersAsWorkspaces(["/root/a", "/root/b"], "claude", createWorkspace).catch((e) => e);

    expect(err).toBeInstanceOf(OpenFoldersError);
    expect((err as InstanceType<typeof OpenFoldersError>).createdIds).toEqual([]);
    expect((err as InstanceType<typeof OpenFoldersError>).reason).toBe(reason);
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});

describe("openPickedFolderAsWorkspace", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("remote-id"));

  beforeEach(() => {
    openDialog.mockReset();
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p-remote");
    createWorkspace.mockReset().mockResolvedValue("remote-id");
  });

  it("finds-or-creates the project on that host and creates a remote workspace without opening a dialog", async () => {
    const id = await openPickedFolderAsWorkspace("/srv/api", "prod", "claude", createWorkspace);
    expect(openDialog).not.toHaveBeenCalled();
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/srv/api", "claude", "prod");
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "api",
      folder: "/srv/api",
      agentId: "claude",
      projectId: "p-remote",
      remoteHost: "prod",
    });
    expect(id).toBe("remote-id");
  });

  it("propagates a failure to find-or-create the project without creating a workspace", async () => {
    const reason = new Error("store unavailable");
    mockFindOrCreateProjectByFolder.mockReset().mockRejectedValue(reason);
    await expect(openPickedFolderAsWorkspace("/srv/api", "prod", "claude", createWorkspace)).rejects.toBe(reason);
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("propagates a workspace creation failure", async () => {
    const reason = new Error("disk full");
    createWorkspace.mockReset().mockRejectedValue(reason);
    await expect(openPickedFolderAsWorkspace("/srv/api", "prod", "claude", createWorkspace)).rejects.toBe(reason);
  });
});

describe("launchRemoteFolderAsWorkspace", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("remote-id"));
  const launch = vi.fn();

  beforeEach(() => {
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p-remote");
    createWorkspace.mockReset().mockResolvedValue("remote-id");
    launch.mockReset();
    toastError.mockReset();
  });

  it("launches the created remote workspace", async () => {
    await launchRemoteFolderAsWorkspace("/srv/api", "prod", "claude", createWorkspace, launch);
    expect(launch).toHaveBeenCalledWith("remote-id");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("toasts the host and launches nothing when opening fails", async () => {
    createWorkspace.mockReset().mockRejectedValue(new Error("ssh down"));
    await launchRemoteFolderAsWorkspace("/srv/api", "prod", "claude", createWorkspace, launch);
    expect(launch).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Couldn't open the folder on prod");
  });
});

describe("createWorktreeWorkspace", () => {
  const project = { id: "p1", host: "box", defaultAgentId: "claude" as const };

  it("adds the worktree to the project and creates a workspace named after its branch", async () => {
    const addFolder = vi.fn(() => Promise.resolve());
    const createWorkspace = vi.fn(() => Promise.resolve("ws-wt"));
    const id = await createWorktreeWorkspace(project, { path: "/repo-wt", branch: "feature/x" }, addFolder, createWorkspace);
    expect(id).toBe("ws-wt");
    expect(addFolder).toHaveBeenCalledWith("p1", "/repo-wt");
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "feature/x",
      folder: "/repo-wt",
      agentId: "claude",
      remoteHost: "box",
      projectId: "p1",
    });
  });

  it("falls back to the folder name for a detached worktree", async () => {
    const createWorkspace = vi.fn(() => Promise.resolve("ws-wt"));
    await createWorktreeWorkspace(project, { path: "/work/repo-detached", branch: null }, vi.fn(() => Promise.resolve()), createWorkspace);
    expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ name: "repo-detached" }));
  });

  it("creates a local workspace (no remoteHost) for a project without a host", async () => {
    const createWorkspace = vi.fn(() => Promise.resolve("ws-wt"));
    await createWorktreeWorkspace({ id: "p2", defaultAgentId: "claude" }, { path: "/repo-wt", branch: "b" }, vi.fn(() => Promise.resolve()), createWorkspace);
    expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ remoteHost: undefined, projectId: "p2" }));
  });

  it("rejects without creating a workspace when adding the folder to the project fails", async () => {
    const createWorkspace = vi.fn(() => Promise.resolve("ws-wt"));
    const addFolder = vi.fn(() => Promise.reject(new Error("store write failed")));
    await expect(createWorktreeWorkspace(project, { path: "/repo-wt", branch: "b" }, addFolder, createWorkspace)).rejects.toThrow("store write failed");
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});

describe("createWorkspaceFromDraft", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("ws-new"));

  beforeEach(() => {
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p1");
    mockAddFolder.mockReset().mockResolvedValue(undefined);
    mockCreateGitWorktree.mockReset().mockResolvedValue(undefined);
    projectsState.projects = [];
    createWorkspace.mockReset().mockResolvedValue("ws-new");
  });

  it("opens the picked folder directly when no worktree is asked for", async () => {
    const id = await createWorkspaceFromDraft({ folder: "/repo", agentId: "claude" }, createWorkspace);
    expect(id).toBe("ws-new");
    expect(mockCreateGitWorktree).not.toHaveBeenCalled();
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/repo", "claude", undefined);
    expect(createWorkspace).toHaveBeenCalledWith({ name: "repo", folder: "/repo", agentId: "claude", projectId: "p1", remoteHost: undefined });
  });

  it("uses an explicitly chosen project and adds the folder to it", async () => {
    projectsState.projects = [{ id: "p9", folders: ["/existing"] }];
    const id = await createWorkspaceFromDraft({ folder: "/repo", agentId: "claude", projectId: "p9" }, createWorkspace);
    expect(id).toBe("ws-new");
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(mockAddFolder).toHaveBeenCalledWith("p9", "/repo");
    expect(createWorkspace).toHaveBeenCalledWith({ name: "repo", folder: "/repo", agentId: "claude", projectId: "p9", remoteHost: undefined });
  });

  it("does not re-add a folder the chosen project already has", async () => {
    projectsState.projects = [{ id: "p9", folders: ["/repo"] }];
    await createWorkspaceFromDraft({ folder: "/repo", agentId: "claude", projectId: "p9" }, createWorkspace);
    expect(mockAddFolder).not.toHaveBeenCalled();
  });

  it("creates the worktree at the resolved path and opens a workspace on it in the repo's project", async () => {
    await createWorkspaceFromDraft(
      { folder: "~/src/api", remoteHost: "box", agentId: "codex", worktree: { branch: "feat/x", path: "../api-feat-x", repoRoot: "~/src/api" } },
      createWorkspace,
    );
    expect(mockCreateGitWorktree).toHaveBeenCalledWith("~/src/api", "~/src/api-feat-x", "feat/x", "box");
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("~/src/api", "codex", "box");
    expect(mockAddFolder).toHaveBeenCalledWith("p1", "~/src/api-feat-x");
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "feat/x",
      folder: "~/src/api-feat-x",
      agentId: "codex",
      remoteHost: "box",
      projectId: "p1",
    });
  });

  it("resolves the worktree against the repo root for a subfolder workspace, keeping the subfolder as the git target", async () => {
    await createWorkspaceFromDraft(
      { folder: "/repo/apps/web", agentId: "claude", worktree: { branch: "feat", path: "../repo-feat", repoRoot: "/repo" } },
      createWorkspace,
    );
    expect(mockCreateGitWorktree).toHaveBeenCalledWith("/repo/apps/web", "/repo-feat", "feat", undefined);
    expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ folder: "/repo-feat" }));
  });

  it("names the leftover worktree when a step after creating it fails", async () => {
    createWorkspace.mockRejectedValueOnce(new Error("disk full"));
    await expect(
      createWorkspaceFromDraft({ folder: "/src/repo", agentId: "claude", worktree: { branch: "b", path: "../repo-b", repoRoot: "/src/repo" } }, createWorkspace),
    ).rejects.toThrow("Worktree created at /src/repo-b, but its workspace wasn't: disk full");
  });

  it("creates no workspace when the worktree can't be created", async () => {
    mockCreateGitWorktree.mockRejectedValueOnce(new Error("branch exists"));
    await expect(
      createWorkspaceFromDraft({ folder: "/repo", agentId: "claude", worktree: { branch: "b", path: "../repo-b", repoRoot: "/repo" } }, createWorkspace),
    ).rejects.toThrow("branch exists");
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});
