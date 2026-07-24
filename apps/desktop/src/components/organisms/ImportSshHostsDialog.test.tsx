import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { mockImportHosts } = vi.hoisted(() => ({ mockImportHosts: vi.fn() }));
const mockState = vi.hoisted(() => ({
  hosts: [{ alias: "prod", hostname: "10.0.0.1" }],
  importHosts: mockImportHosts,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: Object.assign(
    (sel: (s: typeof mockState) => unknown) => sel(mockState),
    { getState: () => mockState },
  ),
}));

import { ImportSshHostsDialog } from "./ImportSshHostsDialog";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
  mockImportHosts.mockResolvedValue(undefined);
});

describe("ImportSshHostsDialog", () => {
  it("lists only hosts not already registered", async () => {
    invoke.mockResolvedValue([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByLabelText("Import lab")).toBeInTheDocument();
    expect(screen.queryByLabelText("Import prod")).not.toBeInTheDocument();
  });

  it("shows an empty state when there are no new hosts to import", async () => {
    invoke.mockResolvedValue([{ alias: "prod", hostname: "10.0.0.1" }]);
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByText("No new hosts found in ~/.ssh/config.")).toBeInTheDocument();
  });

  it("shows an error banner when read_ssh_hosts rejects", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to read/i);
  });

  it("keeps import disabled until at least one host is checked, then imports the selection", async () => {
    invoke.mockResolvedValue([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<ImportSshHostsDialog open onOpenChange={onOpenChange} />);

    const importButton = await screen.findByRole("button", { name: "Import selected" });
    expect(importButton).toBeDisabled();

    await user.click(screen.getByLabelText("Import lab"));
    expect(importButton).toBeEnabled();

    await user.click(importButton);

    await waitFor(() =>
      expect(mockImportHosts).toHaveBeenCalledWith([{ alias: "lab", hostname: "10.0.0.2" }]),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
