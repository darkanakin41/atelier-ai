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
});
