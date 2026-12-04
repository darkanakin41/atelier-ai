import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardAttentionRow } from "./DashboardAttentionRow";
import type { SessionAttention } from "@/lib/workspaceTypes";

const attention: SessionAttention = {
  tool: "Bash",
  command: "pnpm test",
  options: ["Yes", "No"],
  summary: "Run the test suite?",
  capturedAt: 0,
};

describe("DashboardAttentionRow", () => {
  it("renders the session, workspace, and project names", () => {
    render(
      <DashboardAttentionRow
        sessionName="Fix bug"
        workspaceName="Alpha"
        projectName="Atelier"
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("Fix bug")).toBeInTheDocument();
    expect(screen.getByText("Alpha · Atelier")).toBeInTheDocument();
  });

  it("appends the host to the location when present", () => {
    render(
      <DashboardAttentionRow
        sessionName="Fix bug"
        workspaceName="Alpha"
        projectName="Atelier"
        host="prod"
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("Alpha · Atelier · prod")).toBeInTheDocument();
  });

  it("shows the tool chip, one-line summary, and compact waiting time", () => {
    render(
      <DashboardAttentionRow
        sessionName="Fix bug"
        workspaceName="Alpha"
        projectName="Atelier"
        attention={attention}
        waitingMs={6 * 60 * 1000}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.getByText("Run the test suite?")).toBeInTheDocument();
    expect(screen.getByText("6m")).toBeInTheDocument();
  });

  it("omits the tool, summary, and wait when there is no attention", () => {
    render(
      <DashboardAttentionRow sessionName="Fix bug" workspaceName="Alpha" projectName="Atelier" onOpen={vi.fn()} />,
    );
    expect(screen.queryByText("Bash")).not.toBeInTheDocument();
    expect(screen.queryByText("6m")).not.toBeInTheDocument();
  });

  it("calls onOpen when clicked", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <DashboardAttentionRow sessionName="Fix bug" workspaceName="Alpha" projectName="Atelier" onOpen={onOpen} />,
    );
    await user.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
