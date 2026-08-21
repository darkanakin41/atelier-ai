import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CommandPaletteOptionRow } from "./CommandPaletteOptionRow";

describe("CommandPaletteOptionRow", () => {
  it("renders as a listbox option with the given id and index", () => {
    render(
      <CommandPaletteOptionRow id="cp-opt-2" isActive={false} index={2}>
        <span>Alpha</span>
      </CommandPaletteOptionRow>,
    );
    const option = screen.getByRole("option", { name: "Alpha" });
    expect(option).toHaveAttribute("id", "cp-opt-2");
    expect(option).toHaveAttribute("data-index", "2");
    expect(option).toHaveAttribute("aria-selected", "false");
  });

  it("marks aria-selected true when active", () => {
    render(
      <CommandPaletteOptionRow id="cp-opt-0" isActive index={0}>
        <span>Alpha</span>
      </CommandPaletteOptionRow>,
    );
    expect(screen.getByRole("option")).toHaveAttribute("aria-selected", "true");
  });
});
