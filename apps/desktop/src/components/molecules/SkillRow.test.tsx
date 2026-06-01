import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillRow } from "./SkillRow";

const row = { name: "pdf-tools", description: "Extract & fill PDF forms", badge: "update" as const };

describe("SkillRow", () => {
  it("renders name, description, and badge", () => {
    render(<SkillRow skill={row} onSelect={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("Extract & fill PDF forms")).toBeInTheDocument();
    expect(screen.getByText("Update")).toBeInTheDocument();
  });
  it("calls onSelect with the name when clicked", () => {
    const onSelect = vi.fn();
    render(<SkillRow skill={row} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });
});
