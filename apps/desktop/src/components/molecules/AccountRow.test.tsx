import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { AccountRow } from "./AccountRow";
import type { AccountMeta } from "@/lib/claudeAccounts";

const account = (over: Partial<AccountMeta>): AccountMeta => ({
  id: "acc-1",
  label: "Work",
  email: null,
  organizationName: null,
  displayName: null,
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("AccountRow", () => {
  it("shows the label and email/org when linked", () => {
    render(<AccountRow account={account({ email: "x@y.z", organizationName: "Acme" })} onDelete={vi.fn()} />);
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });

  it("shows 'Not linked yet' when there is no email", () => {
    render(<AccountRow account={account({})} onDelete={vi.fn()} />);
    expect(screen.getByText("Not linked yet")).toBeInTheDocument();
  });

  it("calls onDelete when the delete button is clicked", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<AccountRow account={account({})} onDelete={onDelete} />);
    await user.click(screen.getByRole("button", { name: "Delete account Work" }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("does not show a delete error by default", () => {
    render(<AccountRow account={account({})} onDelete={vi.fn()} />);
    expect(screen.queryByText("Delete failed.")).not.toBeInTheDocument();
  });

  it("surfaces a delete error with the failure detail in a tooltip", async () => {
    render(<AccountRow account={account({})} onDelete={vi.fn()} deleteError={new Error("disk full")} />);
    const errorEl = screen.getByText("Delete failed.");
    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("disk full");
  });
});
