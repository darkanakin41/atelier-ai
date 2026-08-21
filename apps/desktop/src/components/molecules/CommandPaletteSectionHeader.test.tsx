import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CommandPaletteSectionHeader } from "./CommandPaletteSectionHeader";

describe("CommandPaletteSectionHeader", () => {
  it("renders the given label", () => {
    render(<CommandPaletteSectionHeader label="Actions" />);
    expect(screen.getByText("Actions")).toBeInTheDocument();
  });

  it("marks the header as presentation so it isn't exposed as an invalid listbox child", () => {
    render(<CommandPaletteSectionHeader label="Actions" />);
    expect(screen.getByText("Actions").closest("li")).toHaveAttribute("role", "presentation");
  });
});
