import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GitRepoBadge } from "./GitRepoBadge";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";

vi.mock("@/lib/workspacePanelTab", () => ({ revealWorkspacePanelTab: vi.fn() }));

const info = (patch: Partial<GitRepoInfo> = {}): GitRepoInfo => ({
  isRepo: true,
  branch: "main",
  dirtyCount: 0,
  worktrees: [],
  repoPrefix: "",
  ...patch,
});

describe("GitRepoBadge", () => {
  it("renders nothing when the folder is not a repo", () => {
    const { container } = render(<GitRepoBadge info={info({ isRepo: false, branch: null })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the branch name and no dirty-count chip when clean", () => {
    render(<GitRepoBadge info={info({ branch: "feature/x", dirtyCount: 0 })} />);
    expect(screen.getByTitle("Branch: feature/x")).toHaveTextContent("feature/x");
    expect(screen.queryByTitle(/uncommitted/)).toBeNull();
  });

  it("renders the dirty-file count with singular wording at 1", () => {
    render(<GitRepoBadge info={info({ dirtyCount: 1 })} />);
    expect(screen.getByTitle("1 uncommitted file")).toHaveTextContent("1");
  });

  it("renders the dirty-file count with plural wording above 1", () => {
    render(<GitRepoBadge info={info({ dirtyCount: 3 })} />);
    expect(screen.getByTitle("3 uncommitted files")).toHaveTextContent("3");
  });

  it("renders nothing for the branch when it's null (detached HEAD)", () => {
    render(<GitRepoBadge info={info({ branch: null, dirtyCount: 2 })} />);
    expect(screen.queryByTitle(/^Branch:/)).toBeNull();
    expect(screen.getByTitle("2 uncommitted files")).toBeInTheDocument();
  });

  it("renders as a non-interactive span when there's no workspace for the folder", () => {
    render(<GitRepoBadge info={info()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders as a non-interactive span when there's nothing to show (detached HEAD, clean tree)", () => {
    render(
      <GitRepoBadge
        info={info({ branch: null, dirtyCount: 0 })}
        workspaceId="ws-1"
        folder="/repo"
        onOpenWorkspace={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders as a real button when a workspace, folder, and open handler are provided", () => {
    render(<GitRepoBadge info={info()} workspaceId="ws-1" folder="/repo" onOpenWorkspace={vi.fn()} />);
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("clicking the badge scopes the Git Panel to the folder, focuses it, and opens the workspace by id", async () => {
    const { revealWorkspacePanelTab } = await import("@/lib/workspacePanelTab");
    const onOpenWorkspace = vi.fn();
    const user = userEvent.setup();
    render(<GitRepoBadge info={info()} workspaceId="ws-1" folder="/repo" onOpenWorkspace={onOpenWorkspace} />);

    await user.click(screen.getByRole("button"));

    expect(revealWorkspacePanelTab).toHaveBeenCalledWith("ws-1", "git", "/repo");
    expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("pressing Enter on the focused badge triggers the same open behavior", async () => {
    const onOpenWorkspace = vi.fn();
    const user = userEvent.setup();
    render(<GitRepoBadge info={info()} workspaceId="ws-1" folder="/repo" onOpenWorkspace={onOpenWorkspace} />);

    await user.tab();
    expect(screen.getByRole("button")).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });
});
