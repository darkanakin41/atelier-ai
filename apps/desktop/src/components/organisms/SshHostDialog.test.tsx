import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockAddHost, mockUpdateHost } = vi.hoisted(() => ({
  mockAddHost: vi.fn(),
  mockUpdateHost: vi.fn(),
}));

const mockState = vi.hoisted(() => ({
  hosts: [{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }] as {
    alias: string;
    hostname?: string;
    user?: string;
    port?: number;
  }[],
  addHost: mockAddHost,
  updateHost: mockUpdateHost,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

import { SshHostDialog } from "./SshHostDialog";

beforeEach(() => {
  mockAddHost.mockReset().mockResolvedValue(undefined);
  mockUpdateHost.mockReset().mockResolvedValue(undefined);
  mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }];
});

describe("SshHostDialog", () => {
  it("has accessible labels for every field", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Alias")).toBeInTheDocument();
    expect(screen.getByLabelText("Hostname")).toBeInTheDocument();
    expect(screen.getByLabelText("User")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toBeInTheDocument();
  });

  it("shows no validation errors when first opened", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Alias is required")).not.toBeInTheDocument();
    expect(screen.queryByText("Hostname is required")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add host" })).toBeEnabled();
  });

  it("shows a field's error once it has been blurred", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.click(screen.getByLabelText("Alias"));
    await user.tab();
    expect(screen.getByText("Alias is required")).toBeInTheDocument();
    expect(screen.queryByText("Hostname is required")).not.toBeInTheDocument();
  });

  it("reveals every error and disables submit after an invalid submit attempt", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add host" }));

    expect(mockAddHost).not.toHaveBeenCalled();
    expect(screen.getByText("Alias is required")).toBeInTheDocument();
    expect(screen.getByText("Hostname is required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add host" })).toBeDisabled();

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    expect(screen.getByRole("button", { name: "Add host" })).toBeEnabled();
  });

  it("clears revealed errors when the dialog is closed and reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add host" }));
    expect(screen.getByText("Alias is required")).toBeInTheDocument();

    rerender(<SshHostDialog open={false} onOpenChange={vi.fn()} />);
    rerender(<SshHostDialog open onOpenChange={vi.fn()} />);

    expect(screen.queryByText("Alias is required")).not.toBeInTheDocument();
    expect(screen.queryByText("Hostname is required")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add host" })).toBeEnabled();
  });

  it("shows an error for a duplicate alias and refuses to submit it", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);

    await user.type(screen.getByLabelText("Alias"), "prod");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");

    expect(screen.getByText("Alias is already registered")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add host" }));
    expect(mockAddHost).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add host" })).toBeDisabled();
  });

  it("calls addHost with the trimmed form values on submit in add mode", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: "Add host" }));

    expect(mockAddHost).toHaveBeenCalledWith({
      alias: "lab",
      hostname: "10.0.0.2",
      user: undefined,
      port: 2222,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("pre-fills fields and disables the alias field in edit mode", () => {
    render(
      <SshHostDialog
        open
        onOpenChange={vi.fn()}
        host={{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }}
      />,
    );
    expect(screen.getByLabelText("Alias")).toHaveValue("prod");
    expect(screen.getByLabelText("Alias")).toBeDisabled();
    expect(screen.getByLabelText("Hostname")).toHaveValue("10.0.0.1");
    expect(screen.getByLabelText("Port")).toHaveValue("22");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });

  it("calls updateHost (not addHost) on submit in edit mode", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SshHostDialog
        open
        onOpenChange={onOpenChange}
        host={{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }}
      />,
    );

    await user.clear(screen.getByLabelText("Hostname"));
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.9");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(mockUpdateHost).toHaveBeenCalledWith("prod", {
      alias: "prod",
      hostname: "10.0.0.9",
      user: "root",
      port: 22,
    });
    expect(mockAddHost).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
