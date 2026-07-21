import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SubagentRow } from "./SubagentRow";

describe("SubagentRow", () => {
  it("renders the label and a 'running' status when not blocked", () => {
    render(<SubagentRow node={{ label: "Fix auth bug", status: "running" }} parentBlocked={false} />);
    expect(screen.getByText("Fix auth bug")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
  });

  it("renders a 'waiting' status when running and the parent session is blocked", () => {
    render(<SubagentRow node={{ label: "Fix auth bug", status: "running" }} parentBlocked={true} />);
    expect(screen.getByText("waiting")).toBeInTheDocument();
  });

  it("renders a 'done' status regardless of parentBlocked", () => {
    render(<SubagentRow node={{ label: "Review PR", status: "done", detail: "Done (1 tool use)" }} parentBlocked={true} />);
    expect(screen.getByText("done")).toBeInTheDocument();
  });

  it("renders a 'failed' status", () => {
    render(<SubagentRow node={{ label: "Run migration", status: "failed", detail: "Error: timeout" }} parentBlocked={false} />);
    expect(screen.getByText("failed")).toBeInTheDocument();
  });

  it("does not show detail until expanded", () => {
    render(<SubagentRow node={{ label: "Review PR", status: "done", detail: "Done (1 tool use)" }} parentBlocked={false} />);
    expect(screen.queryByText("Done (1 tool use)")).not.toBeInTheDocument();
  });

  it("toggles detail visibility on click when detail is present", () => {
    render(<SubagentRow node={{ label: "Review PR", status: "done", detail: "Done (1 tool use)" }} parentBlocked={false} />);
    fireEvent.click(screen.getByText("Review PR"));
    expect(screen.getByText("Done (1 tool use)")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Review PR"));
    expect(screen.queryByText("Done (1 tool use)")).not.toBeInTheDocument();
  });

  it("disables the toggle when there is no detail", () => {
    render(<SubagentRow node={{ label: "Long task", status: "running" }} parentBlocked={false} />);
    expect(screen.getByText("Long task").closest("button")).toBeDisabled();
  });
});
