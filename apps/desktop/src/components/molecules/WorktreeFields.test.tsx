import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WorktreeFields } from "./WorktreeFields";

describe("WorktreeFields", () => {
  it("renders labelled branch and path fields with their values", () => {
    render(<WorktreeFields branch="feat" path="../repo-feat" onBranchChange={vi.fn()} onPathChange={vi.fn()} />);
    expect(screen.getByLabelText("Branch")).toHaveValue("feat");
    expect(screen.getByLabelText("Path")).toHaveValue("../repo-feat");
  });

  it("reports edits to each field", () => {
    const onBranchChange = vi.fn();
    const onPathChange = vi.fn();
    render(<WorktreeFields branch="" path="" onBranchChange={onBranchChange} onPathChange={onPathChange} />);
    fireEvent.change(screen.getByLabelText("Branch"), { target: { value: "fix" } });
    fireEvent.change(screen.getByLabelText("Path"), { target: { value: "../x" } });
    expect(onBranchChange).toHaveBeenCalledWith("fix");
    expect(onPathChange).toHaveBeenCalledWith("../x");
  });
});
