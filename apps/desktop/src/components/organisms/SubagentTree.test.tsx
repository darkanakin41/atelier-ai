import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SubagentTree } from "./SubagentTree";

describe("SubagentTree", () => {
  it("shows an empty message when there are no subagents", () => {
    render(<SubagentTree nodes={[]} parentBlocked={false} />);
    expect(screen.getByText("No subagents in this session yet.")).toBeInTheDocument();
  });

  it("renders one row per node", () => {
    render(
      <SubagentTree
        nodes={[
          { label: "First task", status: "done", detail: "Done" },
          { label: "Second task", status: "running" },
        ]}
        parentBlocked={false}
      />,
    );
    expect(screen.getByText("First task")).toBeInTheDocument();
    expect(screen.getByText("Second task")).toBeInTheDocument();
  });

  it("forwards parentBlocked to rows, showing a running node as waiting", () => {
    render(<SubagentTree nodes={[{ label: "Running task", status: "running" }]} parentBlocked={true} />);
    expect(screen.getByText("waiting")).toBeInTheDocument();
  });

  it("shows a running node as running when the parent session isn't blocked", () => {
    render(<SubagentTree nodes={[{ label: "Running task", status: "running" }]} parentBlocked={false} />);
    expect(screen.getByText("running")).toBeInTheDocument();
  });
});
