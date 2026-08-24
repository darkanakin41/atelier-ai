import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GitRepoBadge } from "./GitRepoBadge";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";

const info = (patch: Partial<GitRepoInfo> = {}): GitRepoInfo => ({
  isRepo: true,
  branch: "main",
  dirtyCount: 0,
  worktrees: [],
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
});
