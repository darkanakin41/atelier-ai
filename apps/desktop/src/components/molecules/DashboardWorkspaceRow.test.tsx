import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardWorkspaceRow } from "./DashboardWorkspaceRow";

describe("DashboardWorkspaceRow", () => {
  it("renders the workspace name, project name, and meta text", () => {
    render(
      <DashboardWorkspaceRow name="Alpha" projectName="Atelier" status="working" meta="2 sessions" onOpen={vi.fn()} />,
    );
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Atelier")).toBeInTheDocument();
    expect(screen.getByText("2 sessions")).toBeInTheDocument();
  });

  it("calls onOpen when clicked", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<DashboardWorkspaceRow name="Alpha" projectName="Atelier" status="idle" meta="2h ago" onOpen={onOpen} />);
    await user.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
