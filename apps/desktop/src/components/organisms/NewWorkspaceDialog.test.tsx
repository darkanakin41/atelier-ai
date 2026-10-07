import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { openDialog, mockCreateFromDraft, mockToastError, mockCreate, settingsState, sshState } = vi.hoisted(() => ({
  openDialog: vi.fn(),
  mockCreateFromDraft: vi.fn(),
  mockToastError: vi.fn(),
  mockCreate: vi.fn(),
  settingsState: { defaultAgentId: "claude", defaultLaunchOptions: {} },
  sshState: { hosts: [{ alias: "prod" }] as { alias: string }[] },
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
  RemoteFolderPicker: ({ host, onSelect }: { host: string; onSelect: (path: string) => void }) => (
    <button type="button" onClick={() => onSelect(`~/src/api-on-${host}`)}>
      remote picker
    </button>
  ),
}));
vi.mock("@/lib/openFolderWorkspace", () => ({ createWorkspaceFromDraft: mockCreateFromDraft }));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof settingsState) => unknown) => sel(settingsState),
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof sshState) => unknown) => sel(sshState),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { create: typeof mockCreate }) => unknown) => sel({ create: mockCreate }),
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
  mockToastError.mockReset();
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
        { folder: "C:/code/app", remoteHost: undefined, agentId: "codex", worktree: { branch: "feat/x", path: "../app-feat-x" } },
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
