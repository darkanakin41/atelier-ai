import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DirEntry } from "./DirEntry";

describe("DirEntry", () => {
  it("renders the directory name", () => {
    render(
      <ul>
        <DirEntry name="projects" onNavigate={vi.fn()} />
      </ul>,
    );
    expect(screen.getByText("projects")).toBeInTheDocument();
  });

  it("calls onNavigate when clicked", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(
      <ul>
        <DirEntry name="projects" onNavigate={onNavigate} />
      </ul>,
    );
    await user.click(screen.getByRole("button", { name: "projects" }));
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it("is not selected by default", () => {
    render(
      <ul>
        <DirEntry name="projects" onNavigate={vi.fn()} />
      </ul>,
    );
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-current");
  });

  it("reflects the selected prop", () => {
    render(
      <ul>
        <DirEntry name="projects" onNavigate={vi.fn()} selected />
      </ul>,
    );
    expect(screen.getByRole("button")).toHaveAttribute("aria-current", "true");
  });
});
