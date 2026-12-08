import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { openDialog, mockCreateFromDraft, mockReadRepoInfo, mockToastError, mockCreate, settingsState, sshState, projectsState } = vi.hoisted(() => ({
  mockReadRepoInfo: vi.fn(),
  openDialog: vi.fn(),
  mockCreateFromDraft: vi.fn(),
  mockToastError: vi.fn(),
  mockCreate: vi.fn(),
  settingsState: { defaultAgentId: "claude", defaultLaunchOptions: {} },
  sshState: { hosts: [{ alias: "prod" }] as { alias: string }[] },
  projectsState: { projects: [] as { id: string; name: string; folders: string[]; host?: string; defaultAgentId: string }[] },
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));
vi.mock("@/components/RemoteFolderPicker", () => ({
  RemoteFolderPicker: ({ host, initialPath, onSelect }: { host: string; initialPath?: string; onSelect: (path: string) => void }) => (
    <button type="button" data-initial-path={initialPath} onClick={() => onSelect(`~/src/api-on-${host}`)}>
      remote picker
    </button>
  ),
}));
vi.mock("@/lib/openFolderWorkspace", () => ({ createWorkspaceFromDraft: mockCreateFromDraft }));
vi.mock("@/lib/gitRepoInfo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gitRepoInfo")>()),
  readGitRepoInfo: mockReadRepoInfo,
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof settingsState) => unknown) => sel(settingsState),
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof sshState) => unknown) => sel(sshState),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { create: typeof mockCreate }) => unknown) => sel({ create: mockCreate }),
}));
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: typeof projectsState) => unknown) => sel(projectsState),
}));

import { NewWorkspaceDialog } from "./NewWorkspaceDialog";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  openDialog.mockReset().mockResolvedValue("C:/code/app");
  mockCreateFromDraft.mockReset().mockResolvedValue("ws-new");
  mockReadRepoInfo.mockReset().mockResolvedValue({ isRepo: true, repoPrefix: "" });
  mockToastError.mockReset();
  projectsState.projects = [];
});

function renderDialog() {
  const onOpenChange = vi.fn();
  const onLaunch = vi.fn();
  render(<NewWorkspaceDialog open onOpenChange={onOpenChange} onLaunch={onLaunch} />);
  return { onOpenChange, onLaunch };
}

async function pickLocalFolder() {
  await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
  await screen.findByText("C:/code/app");
}

describe("NewWorkspaceDialog", () => {
  it("blocks Launch until a folder is picked and hides the worktree fields until then", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getByText("Pick a folder")).toBeInTheDocument();
    expect(screen.queryByLabelText("Branch")).not.toBeInTheDocument();
  });

  it("launches a local folder with the default agent and closes", async () => {
    const { onOpenChange, onLaunch } = renderDialog();
    await pickLocalFolder();
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith("ws-new", {}));
    expect(mockCreateFromDraft).toHaveBeenCalledWith(
      { folder: "C:/code/app", remoteHost: undefined, agentId: "claude", worktree: undefined },
      mockCreate,
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("picks a remote folder inline once a host is chosen", async () => {
    const { onLaunch } = renderDialog();
    await userEvent.click(screen.getByRole("combobox", { name: "MACHINE" }));
    await userEvent.click(screen.getByRole("option", { name: "prod" }));
    await userEvent.click(screen.getByRole("button", { name: "remote picker" }));
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() => expect(onLaunch).toHaveBeenCalled());
    expect(mockCreateFromDraft).toHaveBeenCalledWith(
      expect.objectContaining({ folder: "~/src/api-on-prod", remoteHost: "prod" }),
      mockCreate,
    );
  });

  it("uses the picked machine's default agent and starts its picker at its workspace root", async () => {
    sshState.hosts = [{ alias: "prod", defaultAgentId: "opencode", workspaceRoot: "~/work" } as { alias: string }];
    const { onLaunch } = renderDialog();
    await userEvent.click(screen.getByRole("combobox", { name: "MACHINE" }));
    await userEvent.click(screen.getByRole("option", { name: "prod" }));
    expect(screen.getByRole("button", { name: "remote picker" })).toHaveAttribute("data-initial-path", "~/work");
    await userEvent.click(screen.getByRole("button", { name: "remote picker" }));
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() => expect(onLaunch).toHaveBeenCalled());
    expect(mockCreateFromDraft).toHaveBeenCalledWith(expect.objectContaining({ agentId: "opencode" }), mockCreate);
    sshState.hosts = [{ alias: "prod" }];
  });

  it("clears the folder when the machine changes", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.click(screen.getByRole("combobox", { name: "MACHINE" }));
    await userEvent.click(screen.getByRole("option", { name: "prod" }));
    expect(screen.queryByText("C:/code/app")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
  });

  it("passes a new branch with its derived worktree path, and the picked agent", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.type(screen.getByLabelText("Branch"), "feat/x");
    expect(screen.getByLabelText("Path")).toHaveValue("../app-feat-x");
    await userEvent.click(screen.getByRole("radio", { name: /Codex/ }));
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() =>
      expect(mockCreateFromDraft).toHaveBeenCalledWith(
        { folder: "C:/code/app", remoteHost: undefined, agentId: "codex", worktree: { branch: "feat/x", path: "../app-feat-x", repoRoot: "C:/code/app" } },
        mockCreate,
      ),
    );
  });

  it("blocks Launch when a branch is set but its path is cleared", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.type(screen.getByLabelText("Branch"), "feat");
    await userEvent.clear(screen.getByLabelText("Path"));
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getByText("Enter a worktree path")).toBeInTheDocument();
  });

  it("forwards launch options to onLaunch", async () => {
    const { onLaunch } = renderDialog();
    await pickLocalFolder();
    await userEvent.click(screen.getByRole("button", { name: /Launch options/ }));
    await userEvent.click(screen.getByLabelText(/plan mode/i));
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith("ws-new", { planMode: true }));
  });

  it("treats a whitespace-only branch as no worktree", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.type(screen.getByLabelText("Branch"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() =>
      expect(mockCreateFromDraft).toHaveBeenCalledWith(expect.objectContaining({ worktree: undefined }), mockCreate),
    );
  });

  it("refuses a ~ worktree path on this machine", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.type(screen.getByLabelText("Branch"), "feat");
    await userEvent.clear(screen.getByLabelText("Path"));
    await userEvent.type(screen.getByLabelText("Path"), "~/wt");
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getByText("A ~ path only works on a remote host")).toBeInTheDocument();
  });

  it("launches once on a double click, and can't be dismissed mid-launch", async () => {
    let finish: (id: string) => void = () => {};
    mockCreateFromDraft.mockImplementationOnce(() => new Promise<string>((resolve) => (finish = resolve)));
    const { onOpenChange, onLaunch } = renderDialog();
    await pickLocalFolder();
    const launch = screen.getByRole("button", { name: "Launch" });
    await userEvent.dblClick(launch);
    expect(mockCreateFromDraft).toHaveBeenCalledTimes(1);
    expect(launch).toBeDisabled();

    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();

    finish("ws-new");
    await waitFor(() => expect(onLaunch).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("resets the form when reopened", async () => {
    const props = { onOpenChange: vi.fn(), onLaunch: vi.fn() };
    const { rerender } = render(<NewWorkspaceDialog open {...props} />);
    await pickLocalFolder();
    rerender(<NewWorkspaceDialog open={false} {...props} />);
    rerender(<NewWorkspaceDialog open {...props} />);
    expect(screen.queryByText("C:/code/app")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose folder…" })).toBeInTheDocument();
  });

  it("derives a subfolder's worktree beside the repo root", async () => {
    mockReadRepoInfo.mockResolvedValue({ isRepo: true, repoPrefix: "apps/web/" });
    openDialog.mockResolvedValue("/repo/apps/web");
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await userEvent.type(await screen.findByLabelText("Branch"), "feat");
    expect(mockReadRepoInfo).toHaveBeenCalledWith("/repo/apps/web", undefined);
    expect(screen.getByLabelText("Path")).toHaveValue("../repo-feat");
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() =>
      expect(mockCreateFromDraft).toHaveBeenCalledWith(
        expect.objectContaining({ folder: "/repo/apps/web", worktree: { branch: "feat", path: "../repo-feat", repoRoot: "/repo" } }),
        mockCreate,
      ),
    );
  });

  it("offers no worktree for a folder outside a git repo", async () => {
    mockReadRepoInfo.mockResolvedValue({ isRepo: false, repoPrefix: "" });
    renderDialog();
    await pickLocalFolder();
    await waitFor(() => expect(mockReadRepoInfo).toHaveBeenCalled());
    expect(screen.queryByLabelText("Branch")).not.toBeInTheDocument();
  });

  it("on a remote host, accepts ~/ worktree paths but refuses ~user", async () => {
    renderDialog();
    await userEvent.click(screen.getByRole("combobox", { name: "MACHINE" }));
    await userEvent.click(screen.getByRole("option", { name: "prod" }));
    await userEvent.click(screen.getByRole("button", { name: "remote picker" }));
    await userEvent.type(await screen.findByLabelText("Branch"), "feat");
    await userEvent.clear(screen.getByLabelText("Path"));
    await userEvent.type(screen.getByLabelText("Path"), "~bob/x");
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getByText("Only ~ or ~/… is supported")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Path"));
    await userEvent.type(screen.getByLabelText("Path"), "~/wt");
    expect(screen.getByRole("button", { name: "Launch" })).toBeEnabled();
  });

  it("can launch again after a failed launch", async () => {
    mockCreateFromDraft.mockRejectedValueOnce(new Error("boom"));
    const { onLaunch } = renderDialog();
    await pickLocalFolder();
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith("ws-new", {}));
    expect(mockCreateFromDraft).toHaveBeenCalledTimes(2);
  });

  it("disables Launch with a note while the repo check is pending, and ignores a stale result after the folder changes", async () => {
    let resolveFirst: (info: { isRepo: boolean; repoPrefix: string }) => void = () => {};
    mockReadRepoInfo.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    mockReadRepoInfo.mockResolvedValueOnce({ isRepo: false, repoPrefix: "" });
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await screen.findByText("C:/code/app");
    expect(screen.getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getAllByText("Checking repository…").length).toBeGreaterThan(0);

    openDialog.mockResolvedValue("C:/code/other");
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    await screen.findByText("C:/code/other");
    await waitFor(() => expect(screen.getByRole("button", { name: "Launch" })).toBeEnabled());

    resolveFirst({ isRepo: true, repoPrefix: "" });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByLabelText("Branch")).not.toBeInTheDocument();
  });

  it("launches as a plain folder when the repo check fails", async () => {
    mockReadRepoInfo.mockRejectedValue(new Error("not readable"));
    const { onLaunch } = renderDialog();
    await pickLocalFolder();
    await waitFor(() => expect(screen.getByRole("button", { name: "Launch" })).toBeEnabled());
    expect(screen.queryByLabelText("Branch")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    await waitFor(() => expect(onLaunch).toHaveBeenCalled());
    expect(mockCreateFromDraft).toHaveBeenCalledWith(expect.objectContaining({ worktree: undefined }), mockCreate);
  });

  it("checks the repo on the picked host", async () => {
    renderDialog();
    await userEvent.click(screen.getByRole("combobox", { name: "MACHINE" }));
    await userEvent.click(screen.getByRole("option", { name: "prod" }));
    await userEvent.click(screen.getByRole("button", { name: "remote picker" }));
    await waitFor(() => expect(mockReadRepoInfo).toHaveBeenCalledWith("~/src/api-on-prod", "prod"));
  });

  it("clears a typed branch when the folder changes", async () => {
    renderDialog();
    await pickLocalFolder();
    await userEvent.type(await screen.findByLabelText("Branch"), "feat");
    openDialog.mockResolvedValue("C:/code/other");
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    await screen.findByText("C:/code/other");
    expect(await screen.findByLabelText("Branch")).toHaveValue("");
  });

  it("keeps the dialog open and toasts when creation fails", async () => {
    mockCreateFromDraft.mockRejectedValueOnce(new Error("branch exists"));
    const { onOpenChange, onLaunch } = renderDialog();
    await pickLocalFolder();
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("Couldn't create workspace", { description: "branch exists" }),
    );
    expect(onLaunch).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("NewWorkspaceDialog project context", () => {
  it("pre-selects the context project's machine, folder and default agent", async () => {
    projectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier"], host: "prod", defaultAgentId: "opencode" },
    ];
    render(<NewWorkspaceDialog open onOpenChange={vi.fn()} onLaunch={vi.fn()} projectId="p1" />);

    expect(screen.getByLabelText("PROJECT")).toHaveValue("p1");
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("/repo/atelier")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "OpenCode" })).toHaveAttribute("aria-checked", "true");
  });

  it("launches into the chosen project and passes its id to the create step", async () => {
    projectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier"], defaultAgentId: "claude" },
    ];
    const onLaunch = vi.fn();
    render(<NewWorkspaceDialog open onOpenChange={vi.fn()} onLaunch={onLaunch} projectId="p1" />);

    await userEvent.click(screen.getByRole("button", { name: "Launch" }));

    await waitFor(() => expect(onLaunch).toHaveBeenCalledWith("ws-new", {}));
    expect(mockCreateFromDraft).toHaveBeenCalledWith(
      expect.objectContaining({ folder: "/repo/atelier", projectId: "p1" }),
      mockCreate,
    );
  });

  it("switching project reseeds its machine and first folder", async () => {
    projectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier"], defaultAgentId: "claude" },
      { id: "p2", name: "Docs", folders: ["/repo/docs"], host: "prod", defaultAgentId: "opencode" },
    ];
    render(<NewWorkspaceDialog open onOpenChange={vi.fn()} onLaunch={vi.fn()} />);

    await userEvent.selectOptions(screen.getByLabelText("PROJECT"), "p2");
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("/repo/docs")).toBeInTheDocument();
  });

  it("launches on Enter from a text input (the reason shows inline until then)", async () => {
    const onLaunch = vi.fn();
    render(<NewWorkspaceDialog open onOpenChange={vi.fn()} onLaunch={onLaunch} />);
    await pickLocalFolder();
    await userEvent.type(await screen.findByLabelText("Branch"), "feat/x");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(onLaunch).toHaveBeenCalled());
  });
});
