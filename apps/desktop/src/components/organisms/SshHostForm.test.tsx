import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockState = vi.hoisted(() => ({
  hosts: [{ alias: "prod", hostname: "10.0.0.1" }] as { alias: string; hostname?: string }[],
  addHost: vi.fn(),
  updateHost: vi.fn(),
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { defaultAgentId: string }) => unknown) => sel({ defaultAgentId: "claude" }),
}));

import { SshHostForm } from "./SshHostForm";

beforeEach(() => {
  mockState.addHost.mockReset().mockResolvedValue(undefined);
  mockState.updateHost.mockReset().mockResolvedValue(undefined);
});

describe("SshHostForm", () => {
  it("saves an edited host in place and reports it", async () => {
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<SshHostForm host={mockState.hosts[0]} onSaved={onSaved} />);

    await user.clear(screen.getByLabelText("Hostname"));
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.9");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockState.updateHost).toHaveBeenCalledWith("prod", expect.objectContaining({ hostname: "10.0.0.9" }));
  });

  it("renders the caller's secondary actions beside its own", () => {
    render(<SshHostForm secondaryActions={<button type="button">Remove machine</button>} />);
    expect(screen.getByRole("button", { name: "Remove machine" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add machine" })).toBeInTheDocument();
  });

  it("focuses the alias only when asked to", () => {
    const { unmount } = render(<SshHostForm />);
    expect(screen.getByLabelText("Alias")).not.toHaveFocus();
    unmount();
    render(<SshHostForm focusAliasOnMount />);
    expect(screen.getByLabelText("Alias")).toHaveFocus();
  });
});
