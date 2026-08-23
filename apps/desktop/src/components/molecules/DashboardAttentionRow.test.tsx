import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardAttentionRow } from "./DashboardAttentionRow";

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
