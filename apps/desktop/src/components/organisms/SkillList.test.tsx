import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillList } from "./SkillList";

const rows = [
  { name: "pdf-tools", description: "PDF", badge: "local" as const },
  { name: "brainstorming", description: "Ideas", badge: "local" as const },
];

describe("SkillList", () => {
  it("renders all rows", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} onRefresh={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("brainstorming")).toBeInTheDocument();
  });
  it("filters by the typed query", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} onRefresh={() => {}} />);
    fireEvent.change(screen.getByLabelText("Filter skills"), { target: { value: "pdf" } });
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.queryByText("brainstorming")).not.toBeInTheDocument();
  });
  it("shows an empty message when there are no skills", () => {
    render(<SkillList rows={[]} status="done" onSelect={() => {}} onRefresh={() => {}} />);
    expect(screen.getByText("No skills found.")).toBeInTheDocument();
  });
  it("explains the empty state and offers a refresh action", () => {
    const onRefresh = vi.fn();
    render(<SkillList rows={[]} status="done" onSelect={() => {}} onRefresh={onRefresh} />);
    expect(screen.getByText(/add a skill\.md/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });
  it("forwards selection", () => {
    const onSelect = vi.fn();
    render(<SkillList rows={rows} status="done" onSelect={onSelect} onRefresh={() => {}} />);
    fireEvent.click(screen.getByText("pdf-tools"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });
  it("invokes onRefresh when the refresh button is clicked", () => {
    const onRefresh = vi.fn();
    render(<SkillList rows={rows} status="done" onSelect={() => {}} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByLabelText("Refresh skills"));
    expect(onRefresh).toHaveBeenCalledOnce();
  });
  it("disables the refresh button while loading", () => {
    render(<SkillList rows={rows} status="loading" onSelect={() => {}} onRefresh={() => {}} />);
    expect(screen.getByLabelText("Refresh skills")).toBeDisabled();
  });
  it("shows a distinct error affordance (not the empty message) on error", () => {
    render(<SkillList rows={[]} status="error" onSelect={() => {}} onRefresh={() => {}} />);
    expect(screen.getByText("Couldn't load skills.")).toBeInTheDocument();
    expect(screen.queryByText("No skills found.")).not.toBeInTheDocument();
  });
  it("retries from the error state via the Retry button", () => {
    const onRefresh = vi.fn();
    render(<SkillList rows={[]} status="error" onSelect={() => {}} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByText("Retry"));
    expect(onRefresh).toHaveBeenCalledOnce();
  });
});
