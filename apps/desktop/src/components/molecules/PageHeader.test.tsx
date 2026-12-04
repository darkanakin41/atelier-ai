import { render, screen } from "@testing-library/react";
import { createRef } from "react";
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

  it("forwards the title ref to the heading", () => {
    const ref = createRef<HTMLHeadingElement>();
    render(<PageHeader title="Usage" titleRef={ref} />);
    expect(ref.current).toBe(screen.getByRole("heading", { level: 1, name: "Usage" }));
  });

  it("forwards titleTabIndex to the heading", () => {
    render(<PageHeader title="Settings" titleTabIndex={-1} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("tabindex", "-1");
  });

  it("applies the shared page-title class to the heading", () => {
    render(<PageHeader title="Usage" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("text-xl", "font-semibold");
  });
});
