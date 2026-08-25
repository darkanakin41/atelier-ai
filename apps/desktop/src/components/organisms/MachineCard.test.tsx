import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { MachineRow } from "@/lib/claudeAccount";
import type { RegisteredSshHost } from "@/store/sshHosts";

vi.mock("@/components/molecules/ManagedAccountsSection", () => ({
  ManagedAccountsSection: ({ host }: { host?: string }) => (
    <div data-testid="managed-accounts-section">{host ?? "local"}</div>
  ),
}));

import { MachineCard } from "./MachineCard";

const row = (over: Partial<MachineRow>): MachineRow => ({
  id: "local",
  label: "This machine",
  state: "resolved",
  account: { status: "ok", email: "x@y.z", organizationName: "Acme", displayName: "Jane" },
  ...over,
});

describe("MachineCard", () => {
  it("shows the machine name, caption and identity in the header", () => {
    render(<MachineCard row={row({})} />);
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("Currently logged in")).toBeInTheDocument();
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
  });

  it("shows 'Checking…' while pending", () => {
    render(<MachineCard row={row({ state: "pending", account: null })} />);
    expect(screen.getByText("Checking…")).toBeInTheDocument();
  });

  it("surfaces a connection error as a tooltip", async () => {
    render(
      <MachineCard
        row={row({ account: { status: "error", email: null, organizationName: null, displayName: null, error: "timeout" } })}
      />,
    );
    screen.getByText("Connection failed").focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("timeout");
  });

  it("shows the saved logins section by default (expanded)", () => {
    render(<MachineCard row={row({})} />);
    expect(screen.getByTestId("managed-accounts-section")).toHaveTextContent("local");
  });

  it("collapses and re-expands the card", async () => {
    const user = userEvent.setup();
    render(<MachineCard row={row({})} />);
    expect(screen.getByTestId("managed-accounts-section")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { expanded: true }));
    expect(screen.queryByTestId("managed-accounts-section")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByTestId("managed-accounts-section")).toBeInTheDocument();
  });

  it("shows connection settings and edit/remove actions for a remote host", () => {
    const host: RegisteredSshHost = { alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 };
    const onEditHost = vi.fn();
    const onRemoveHost = vi.fn();
    render(<MachineCard row={row({ id: "prod", label: "prod" })} host={host} onEditHost={onEditHost} onRemoveHost={onRemoveHost} />);

    expect(screen.getByText("root@10.0.0.1:22")).toBeInTheDocument();
    expect(screen.getByTestId("managed-accounts-section")).toHaveTextContent("prod");
  });

  it("calls onEditHost and onRemoveHost from the connection settings row", async () => {
    const host: RegisteredSshHost = { alias: "prod", hostname: "10.0.0.1" };
    const onEditHost = vi.fn();
    const onRemoveHost = vi.fn();
    const user = userEvent.setup();
    render(<MachineCard row={row({ id: "prod", label: "prod" })} host={host} onEditHost={onEditHost} onRemoveHost={onRemoveHost} />);

    await user.click(screen.getByRole("button", { name: "Edit prod" }));
    expect(onEditHost).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    expect(onRemoveHost).toHaveBeenCalledOnce();
  });

  it("does not show connection settings for the local machine", () => {
    render(<MachineCard row={row({})} />);
    expect(screen.queryByRole("button", { name: /^Edit /i })).not.toBeInTheDocument();
  });
});
