import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { PageHeader } from "./PageHeader";

describe("PageHeader", () => {
  it("renders an eyebrow, title and meta", () => {
    render(<PageHeader eyebrow="Mission Control" title="Everything, at a glance" meta="3 agents running" />);
    expect(screen.getByText("Mission Control")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Everything, at a glance" })).toBeInTheDocument();
    expect(screen.getByText("3 agents running")).toBeInTheDocument();
  });

  it("renders actions on the right", () => {
    render(<PageHeader title="Project" actions={<button>New workspace</button>} />);
    expect(screen.getByRole("button", { name: "New workspace" })).toBeInTheDocument();
  });

  it("omits optional regions", () => {
    const { container } = render(<PageHeader title="Usage" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Usage");
    expect(container.querySelectorAll("div")).toHaveLength(2);
  });

  it("applies the supplied title id and className", () => {
    const { container } = render(<PageHeader title="Settings" titleId="settings-title" className="px-4" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("id", "settings-title");
    expect(container.firstChild).toHaveClass("px-4");
  });
});
