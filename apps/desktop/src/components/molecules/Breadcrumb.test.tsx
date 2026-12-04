import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Breadcrumb } from "@/components/molecules/Breadcrumb";

describe("Breadcrumb", () => {
  it("renders every segment's label", () => {
    render(<Breadcrumb segments={[{ label: "Acme" }, { label: "Workspace" }, { label: "#02" }]} />);
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("#02")).toBeInTheDocument();
  });

  it("renders a clickable segment with an onClick as a button", async () => {
    const onClick = vi.fn();
    render(<Breadcrumb segments={[{ label: "Acme", onClick }, { label: "Workspace" }]} />);
    await userEvent.click(screen.getByRole("button", { name: "Acme" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("never renders the last segment as a button, even with an onClick", () => {
    const onClick = vi.fn();
    render(<Breadcrumb segments={[{ label: "Acme" }, { label: "Workspace", onClick }]} />);
    expect(screen.queryByRole("button", { name: "Workspace" })).not.toBeInTheDocument();
    expect(screen.getByText("Workspace")).toHaveAttribute("aria-current", "page");
  });

  it("renders a middle segment without an onClick as plain text", () => {
    render(<Breadcrumb segments={[{ label: "Acme" }, { label: "Workspace" }, { label: "#02" }]} />);
    expect(screen.queryByRole("button", { name: "Workspace" })).not.toBeInTheDocument();
  });

  it("grows a clickable segment's pointer target to the 24px minimum while keeping the text size", () => {
    render(<Breadcrumb segments={[{ label: "Acme", onClick: vi.fn() }, { label: "Workspace" }]} />);
    const button = screen.getByRole("button", { name: "Acme" });
    expect(button).toHaveClass("px-1", "py-1", "text-xs");
    expect(button).toHaveClass("relative", "after:absolute", "after:content-['']", "after:-inset-x-0.5");
  });

  it("sets the full label as a title attribute on a clickable (button) segment", () => {
    const onClick = vi.fn();
    render(<Breadcrumb segments={[{ label: "Acme", onClick }, { label: "Workspace" }]} />);
    expect(screen.getByRole("button", { name: "Acme" })).toHaveAttribute("title", "Acme");
  });

  it("sets the full label as a title attribute on a plain-text segment", () => {
    render(<Breadcrumb segments={[{ label: "Acme" }, { label: "Workspace" }, { label: "#02" }]} />);
    expect(screen.getByText("Workspace")).toHaveAttribute("title", "Workspace");
  });
});
