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
