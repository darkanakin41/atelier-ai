import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { ToolItem } from "./ToolItem";

describe("ToolItem", () => {
  it("renders the label and calls onClick when clicked", () => {
    const onClick = vi.fn();
    renderWithTooltip(<ToolItem label="build" onClick={onClick} />);
    fireEvent.click(screen.getByText("build"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not wrap the button in a Tooltip when no title is given", async () => {
    renderWithTooltip(<ToolItem label="build" onClick={vi.fn()} />);
    const button = screen.getByText("build").closest("button")!;
    button.focus();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("shows the title as tooltip content on keyboard focus when given", async () => {
    renderWithTooltip(<ToolItem label="build" title="npm run build" onClick={vi.fn()} />);
    const button = screen.getByText("build").closest("button")!;
    button.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("npm run build");
  });

  it("falls back to the label as a native title attribute on the button when no title is given", () => {
    renderWithTooltip(<ToolItem label="very-long-script-name-that-truncates.sh" onClick={vi.fn()} />);
    const button = screen.getByText("very-long-script-name-that-truncates.sh").closest("button")!;
    expect(button).toHaveAttribute("title", "very-long-script-name-that-truncates.sh");
  });

  it("omits the native title attribute when a title is given, to avoid a double tooltip", () => {
    renderWithTooltip(<ToolItem label="build" title="npm run build" onClick={vi.fn()} />);
    const button = screen.getByText("build").closest("button")!;
    expect(button).not.toHaveAttribute("title");
  });
});
