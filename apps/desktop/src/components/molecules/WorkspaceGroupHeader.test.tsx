import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { WorkspaceGroupHeader } from "./WorkspaceGroupHeader";

describe("WorkspaceGroupHeader", () => {
  it("renders the label and count", () => {
    render(<WorkspaceGroupHeader label="Work Laptop" count={3} collapsed={false} onToggle={vi.fn()} />);
    expect(screen.getByText("Work Laptop")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("shows a chevron-down when expanded and a chevron-right when collapsed", () => {
    const { container, rerender } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} />,
    );
    expect(container.querySelector(".lucide-chevron-down")).toBeInTheDocument();
    expect(container.querySelector(".lucide-chevron-right")).not.toBeInTheDocument();

    rerender(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={true} onToggle={vi.fn()} />);
    expect(container.querySelector(".lucide-chevron-right")).toBeInTheDocument();
    expect(container.querySelector(".lucide-chevron-down")).not.toBeInTheDocument();
  });

  it("says a project needs you only while collapsed, and never shows running in amber", () => {
    const props = { label: "Work", count: 2, onToggle: vi.fn(), blockedCount: 2, workingCount: 1 };
    const { rerender } = render(<WorkspaceGroupHeader {...props} collapsed />);
    expect(screen.getByText("2 need you")).toHaveClass("text-signal-amber");
    expect(screen.getByText("1 running")).toHaveClass("text-pulse");
    expect(screen.getByText("1 running").closest('[class*="signal-amber"]')).toBeNull();

    rerender(<WorkspaceGroupHeader {...props} collapsed={false} />);
    expect(screen.queryByText("2 need you")).not.toBeInTheDocument();
    expect(screen.getByText("1 running")).toBeInTheDocument();
  });

  it("marks the open-project button aria-current only when current", () => {
    const { rerender } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} onOpen={vi.fn()} current />,
    );
    expect(screen.getByRole("button", { current: "page" })).toHaveTextContent("Work Laptop");
    rerender(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { current: "page" })).toBeNull();
  });

  it("calls onToggle when the chevron is clicked", () => {
    const onToggle = vi.fn();
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Work Laptop" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("calls onOpen (not onToggle) when the label is clicked", () => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={onToggle} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("Work Laptop"));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("disables the label button when onOpen is not provided", () => {
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} />);
    expect(screen.getByText("Work Laptop").closest("button")).toBeDisabled();
  });

  it("sets the label as a native title attribute when onOpen is not provided", () => {
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} />);
    expect(screen.getByText("Work Laptop")).toHaveAttribute("title", "Work Laptop");
  });

  it("omits the native title attribute when onOpen is provided, since the row's Tooltip already carries the full label", () => {
    render(<WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("Work Laptop")).not.toHaveAttribute("title");
  });

  it("shows a Monitor icon when host is not set (local machine)", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} />,
    );
    expect(container.querySelector(".lucide-monitor")).toBeInTheDocument();
  });

  it("shows the RemoteHostIcon when a host is set", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="Remote" count={1} collapsed={false} onToggle={vi.fn()} host="myhost" />,
    );
    expect(container.querySelector(".lucide-server")).toBeInTheDocument();
    expect(container.querySelector(".lucide-monitor")).not.toBeInTheDocument();
  });

  it("applies deeper indent when nested is true", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="atelier-ai" count={2} collapsed={false} onToggle={vi.fn()} nested />,
    );
    expect(container.firstElementChild).toHaveClass("pl-4");
  });

  it("applies the default indent when nested is not set", () => {
    const { container } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={2} collapsed={false} onToggle={vi.fn()} />,
    );
    expect(container.firstElementChild).toHaveClass("pl-2");
  });

  it("sets aria-expanded from the collapsed flag and aria-controls from panelId when expanded", () => {
    const { rerender } = render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={false} onToggle={vi.fn()} panelId="group-panel" />,
    );
    let toggle = screen.getByRole("button", { name: "Collapse Work Laptop" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", "group-panel");

    rerender(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={true} onToggle={vi.fn()} panelId="group-panel" />,
    );
    toggle = screen.getByRole("button", { name: "Expand Work Laptop" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("omits aria-controls when collapsed to avoid a dangling reference to the unmounted panel", () => {
    render(
      <WorkspaceGroupHeader label="Work Laptop" count={1} collapsed={true} onToggle={vi.fn()} panelId="group-panel" />,
    );
    expect(screen.getByRole("button", { name: "Expand Work Laptop" })).not.toHaveAttribute("aria-controls");
  });
});
