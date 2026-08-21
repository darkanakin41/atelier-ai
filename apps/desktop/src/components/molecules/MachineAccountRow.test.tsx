import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MachineAccountRow } from "./MachineAccountRow";
import type { MachineRow } from "@/lib/claudeAccount";

const row = (over: Partial<MachineRow>): MachineRow => ({
  id: "local",
  label: "This machine",
  state: "resolved",
  account: { status: "ok", email: "x@y.z", organizationName: "Acme", displayName: "Jane" },
  ...over,
});

describe("MachineAccountRow", () => {
  it("shows email, org and display name when ok", () => {
    render(<MachineAccountRow row={row({})} />);
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Jane")).toBeInTheDocument();
  });

  it("shows 'Checking…' while pending", () => {
    render(<MachineAccountRow row={row({ state: "pending", account: null })} />);
    expect(screen.getByText("Checking…")).toBeInTheDocument();
  });

  it("shows the not-installed summary", () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "not_installed", email: null, organizationName: null, displayName: null },
        })}
      />,
    );
    expect(screen.getByText("Claude Code not installed")).toBeInTheDocument();
  });

  it("shows the connection-failed summary for errors", () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "error", email: null, organizationName: null, displayName: null, error: "timeout" },
        })}
      />,
    );
    expect(screen.getByText("Connection failed")).toBeInTheDocument();
  });

  it("shows the underlying error as tooltip content on keyboard focus", async () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "error", email: null, organizationName: null, displayName: null, error: "timeout" },
        })}
      />,
    );
    screen.getByText("Connection failed").focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("timeout");
  });

  it("does not wrap the summary in a Tooltip when there is no error", async () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "error", email: null, organizationName: null, displayName: null, error: undefined },
        })}
      />,
    );
    screen.getByText("Connection failed").focus();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
