import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DashboardMachineRow } from "./DashboardMachineRow";

describe("DashboardMachineRow", () => {
  it("renders the local machine with a monitor icon and its workspace/running counts", () => {
    const { container } = render(
      <DashboardMachineRow name="This machine" workspaceCount={3} runningCount={2} blocked={false} />,
    );
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("3 workspaces · 2 running")).toBeInTheDocument();
    expect(container.querySelector(".lucide-monitor")).toBeInTheDocument();
    expect(container.querySelector(".lucide-server")).not.toBeInTheDocument();
  });

  it("renders a remote host with a server icon and its counts", () => {
    const { container } = render(
      <DashboardMachineRow name="prod" host="prod" workspaceCount={1} runningCount={1} blocked={false} />,
    );
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("1 workspace · 1 running")).toBeInTheDocument();
    expect(container.querySelector(".lucide-server")).toBeInTheDocument();
    expect(container.querySelector(".lucide-monitor")).not.toBeInTheDocument();
  });

  it("renders 'No workspaces' for a host with none", () => {
    render(<DashboardMachineRow name="lab" host="lab" workspaceCount={0} runningCount={0} blocked={false} />);
    expect(screen.getByText("lab")).toBeInTheDocument();
    expect(screen.getByText("No workspaces")).toBeInTheDocument();
  });

  it("omits the running suffix when nothing on the machine is live", () => {
    render(<DashboardMachineRow name="This machine" workspaceCount={2} runningCount={0} blocked={false} />);
    expect(screen.getByText("2 workspaces")).toBeInTheDocument();
  });

  it("uses the amber tone when any workspace is blocked", () => {
    render(<DashboardMachineRow name="prod" host="prod" workspaceCount={2} runningCount={1} blocked={true} />);
    expect(screen.getByRole("img", { name: "Blocked" }).dataset.tone).toBe("amber");
  });

  it("uses the green tone while a workspace is live, and the muted tone otherwise", () => {
    const { rerender } = render(
      <DashboardMachineRow name="This machine" workspaceCount={1} runningCount={1} blocked={false} />,
    );
    expect(screen.getByRole("img", { name: "Running" }).dataset.tone).toBe("pulse");

    rerender(<DashboardMachineRow name="This machine" workspaceCount={1} runningCount={0} blocked={false} />);
    expect(screen.getByRole("img", { name: "Idle" }).dataset.tone).toBe("muted");
  });

  it("stays non-interactive without onOpen and becomes a button with one", async () => {
    const { rerender } = render(
      <DashboardMachineRow name="This machine" workspaceCount={0} runningCount={0} blocked={false} />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    const onOpen = vi.fn();
    const user = userEvent.setup();
    rerender(
      <DashboardMachineRow name="This machine" workspaceCount={0} runningCount={0} blocked={false} onOpen={onOpen} />,
    );
    await user.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
