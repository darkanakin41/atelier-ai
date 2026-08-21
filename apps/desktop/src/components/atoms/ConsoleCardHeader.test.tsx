import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { ConsoleCardHeader } from "./ConsoleCardHeader";

describe("ConsoleCardHeader", () => {
  it("renders a static div header with the shared label styling when no onToggle is given", () => {
    render(<ConsoleCardHeader label="Files" />);
    const label = screen.getByText("Files");
    expect(label.className).toContain("text-micro");
    expect(label.className).toContain("uppercase");
    expect(label.className).toContain("font-medium");
    expect(label.className).toContain("text-muted-foreground");
    const container = label.parentElement!;
    expect(container.tagName).toBe("DIV");
    expect(container.className).toContain("bg-surface-1");
  });

  it("merges extra className on the static header and renders arbitrary children", () => {
    render(
      <ConsoleCardHeader className="justify-end">
        <span>child</span>
      </ConsoleCardHeader>,
    );
    const container = screen.getByText("child").parentElement!;
    expect(container.className).toContain("justify-end");
    expect(container.className).toContain("bg-surface-1");
  });

  it("renders a button with a chevron and fires onToggle when collapsible", () => {
    const onToggle = vi.fn();
    render(<ConsoleCardHeader label="Tools" collapsed onToggle={onToggle} />);
    const button = screen.getByRole("button");
    expect(button.className).toContain("hover:bg-surface-2");
    expect(button.querySelector("svg")).toBeTruthy();
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("swaps the chevron icon depending on the collapsed flag", () => {
    const { rerender } = render(<ConsoleCardHeader label="Tools" collapsed onToggle={() => {}} />);
    const collapsedIcon = screen.getByRole("button").querySelector("svg")?.getAttribute("class");
    rerender(<ConsoleCardHeader label="Tools" collapsed={false} onToggle={() => {}} />);
    const expandedIcon = screen.getByRole("button").querySelector("svg")?.getAttribute("class");
    expect(collapsedIcon).not.toBe(expandedIcon);
    expect(collapsedIcon).toContain("size-2.5");
    expect(expandedIcon).toContain("size-2.5");
  });

  it("sets aria-expanded from the collapsed flag and aria-controls from panelId when expanded", () => {
    const { rerender } = render(
      <ConsoleCardHeader label="Tools" collapsed={false} onToggle={() => {}} panelId="tools-panel" />,
    );
    let button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", "tools-panel");

    rerender(<ConsoleCardHeader label="Tools" collapsed={true} onToggle={() => {}} panelId="tools-panel" />);
    button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("omits aria-controls when collapsed to avoid a dangling reference to the unmounted panel", () => {
    render(<ConsoleCardHeader label="Tools" collapsed={true} onToggle={() => {}} panelId="tools-panel" />);
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-controls");
  });
});
