import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useUpdates } from "@/store/updates";
import { UpdateNotice } from "./UpdateNotice";

vi.mock("@/lib/updates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updates")>()),
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
}));

const UPDATE = { version: "9.0.0", notes: null, installable: true };

function renderNotice(onInstall = vi.fn()) {
  render(
    <TooltipProvider>
      <UpdateNotice onInstall={onInstall} />
    </TooltipProvider>,
  );
  return onInstall;
}

describe("UpdateNotice", () => {
  beforeEach(() => useUpdates.setState({ status: { kind: "idle" } }));

  it.each(["idle", "checking", "upToDate"] as const)("renders nothing while %s", (kind) => {
    useUpdates.setState({ status: { kind } });
    renderNotice();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("offers the new version and installs on click", () => {
    useUpdates.setState({ status: { kind: "available", update: UPDATE } });
    const onInstall = renderNotice();
    fireEvent.click(screen.getByRole("button", { name: /Update to 9\.0\.0/ }));
    expect(onInstall).toHaveBeenCalled();
  });

  it("points a build that cannot update itself to the releases page", () => {
    useUpdates.setState({ status: { kind: "available", update: { ...UPDATE, installable: false } } });
    renderNotice();
    expect(screen.getByRole("button", { name: /available on the releases page/ })).toBeInTheDocument();
  });

  it("shows the download progress", () => {
    useUpdates.setState({ status: { kind: "downloading", update: UPDATE, downloaded: 1, total: 4 } });
    renderNotice();
    expect(screen.getByRole("status")).toHaveTextContent("Updating 25%");
  });

  it("shows the download without a percent while the size is unknown", () => {
    useUpdates.setState({ status: { kind: "downloading", update: UPDATE, downloaded: 1, total: null } });
    renderNotice();
    expect(screen.getByRole("status")).toHaveTextContent(/^Updating$/);
  });

  it("dismisses a failure on click", () => {
    useUpdates.setState({ status: { kind: "error", message: "offline" } });
    renderNotice();
    fireEvent.click(screen.getByRole("button", { name: /Update failed: offline/ }));
    expect(useUpdates.getState().status).toEqual({ kind: "idle" });
  });
});
