import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderOpen } from "lucide-react";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renders the title prop", () => {
    render(<EmptyState title="No workspaces yet." />);
    expect(screen.getByText("No workspaces yet.")).toBeInTheDocument();
  });

  it("renders as a div container", () => {
    const { container } = render(<EmptyState title="Empty" />);
    expect(container.querySelector("div")).toBeInTheDocument();
  });

  it("applies extra className when provided", () => {
    const { container } = render(<EmptyState title="Empty" className="mt-4" />);
    expect(container.querySelector("div")?.className).toContain("mt-4");
  });

  it("renders icon when provided", () => {
    const { container } = render(<EmptyState title="Empty" icon={FolderOpen} />);
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("does not render svg when icon is not provided", () => {
    const { container } = render(<EmptyState title="Empty" />);
    expect(container.querySelector("svg")).not.toBeInTheDocument();
  });

  it("renders description when provided", () => {
    render(<EmptyState title="Empty" description="Create one to get started." />);
    expect(screen.getByText("Create one to get started.")).toBeInTheDocument();
  });

  it("does not render description when not provided", () => {
    render(<EmptyState title="Empty" />);
    expect(screen.queryByText("Create one to get started.")).not.toBeInTheDocument();
  });

  it("renders action button when provided", () => {
    render(<EmptyState title="Empty" action={{ label: "Add workspace", onClick: vi.fn() }} />);
    expect(screen.getByRole("button", { name: "Add workspace" })).toBeInTheDocument();
  });

  it("does not render action button when not provided", () => {
    render(<EmptyState title="Empty" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("calls onClick when action button is clicked", async () => {
    const onClick = vi.fn();
    render(<EmptyState title="Empty" action={{ label: "Add workspace", onClick }} />);
    await userEvent.click(screen.getByRole("button", { name: "Add workspace" }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});
