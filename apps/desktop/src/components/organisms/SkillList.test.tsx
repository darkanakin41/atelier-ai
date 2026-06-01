import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillList } from "./SkillList";

const rows = [
  { name: "pdf-tools", description: "PDF", badge: "update" as const },
  { name: "brainstorming", description: "Ideas", badge: "installed" as const },
];

describe("SkillList", () => {
  it("renders all rows", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("brainstorming")).toBeInTheDocument();
  });
  it("filters by the typed query", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} />);
    fireEvent.change(screen.getByLabelText("Filter skills"), { target: { value: "pdf" } });
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.queryByText("brainstorming")).not.toBeInTheDocument();
  });
  it("shows an empty message when there are no skills", () => {
    render(<SkillList rows={[]} status="done" onSelect={() => {}} />);
    expect(screen.getByText("No skills found.")).toBeInTheDocument();
  });
  it("forwards selection", () => {
    const onSelect = vi.fn();
    render(<SkillList rows={rows} status="done" onSelect={onSelect} />);
    fireEvent.click(screen.getByText("pdf-tools"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });
});
