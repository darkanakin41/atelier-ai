import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CommandPaletteSectionHeader } from "./CommandPaletteSectionHeader";

describe("CommandPaletteSectionHeader", () => {
  it("renders the given label", () => {
    render(<CommandPaletteSectionHeader label="Actions" />);
    expect(screen.getByText("Actions")).toBeInTheDocument();
  });
});
