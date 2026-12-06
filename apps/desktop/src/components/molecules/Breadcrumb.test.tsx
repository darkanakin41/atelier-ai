import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Breadcrumb } from "@/components/molecules/Breadcrumb";
import { renderWithTooltip } from "@/test/renderWithProviders";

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

describe("Breadcrumb collapse", () => {
  it("keeps only the last two segments visible and folds the rest into a menu", async () => {
    render(
      <Breadcrumb
        collapseMiddle
        segments={[{ label: "Acme" }, { label: "Group" }, { label: "Workspace" }, { label: "#02" }]}
      />,
    );
    expect(screen.queryByText("Acme")).not.toBeInTheDocument();
    expect(screen.queryByText("Group")).not.toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("#02")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show full location" }));
    expect(await screen.findByRole("menuitem", { name: "Acme" })).toBeInTheDocument();
  });

  it("invokes a collapsed segment's onClick from the overflow menu", async () => {
    const onClick = vi.fn();
    render(
      <Breadcrumb
        collapseMiddle
        segments={[{ label: "Acme", onClick }, { label: "Group" }, { label: "Workspace" }, { label: "#02" }]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show full location" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Acme" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps a short three-segment trail fully visible", () => {
    render(
      <Breadcrumb
        collapseMiddle
        segments={[{ label: "Acme" }, { label: "Workspace" }, { label: "#02" }]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Show full location" })).not.toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("#02")).toBeInTheDocument();
  });

  it("does not collapse when there are only two segments", () => {
    render(<Breadcrumb collapseMiddle segments={[{ label: "Workspace" }, { label: "#02" }]} />);
    expect(screen.queryByRole("button", { name: "Show full location" })).not.toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
  });

  it("renders the machine as a chip after the trail", () => {
    renderWithTooltip(<Breadcrumb segments={[{ label: "Workspace" }]} machine={{ label: "prod-box", host: "prod-box" }} />);
    expect(screen.getByText("prod-box")).toBeInTheDocument();
  });
});
