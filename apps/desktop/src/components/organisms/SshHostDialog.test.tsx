import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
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

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { defaultAgentId: string }) => unknown) => sel({ defaultAgentId: "claude" }),
}));

const { mockTestSshConnection, mockValidateIdentity } = vi.hoisted(() => ({
  mockTestSshConnection: vi.fn(),
  mockValidateIdentity: vi.fn(),
}));

vi.mock("@/lib/sshConnectionTest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sshConnectionTest")>()),
  testSshConnection: mockTestSshConnection,
  validateSshIdentityFile: mockValidateIdentity,
}));

import { SshHostDialog } from "./SshHostDialog";

beforeEach(() => {
  mockAddHost.mockReset().mockResolvedValue(undefined);
  mockUpdateHost.mockReset().mockResolvedValue(undefined);
  mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }];
  mockTestSshConnection.mockReset();
  mockValidateIdentity.mockReset().mockResolvedValue(undefined);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const PROD_WITH_KEY = { alias: "prod", hostname: "10.0.0.1", user: "root", port: 22, identityFile: "/keys/prod" };

const FAILED_TEST = {
  identity: null,
  connection: { status: "fail", detail: "me@prod: Permission denied (publickey)." },
  agent: { status: "skipped" },
};

describe("SshHostDialog", () => {
  it("has accessible labels for every field", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Alias")).toBeInTheDocument();
    expect(screen.getByLabelText("Hostname")).toBeInTheDocument();
    expect(screen.getByLabelText("User")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toBeInTheDocument();
    expect(screen.getByLabelText("Identity file")).toBeInTheDocument();
  });

  it("shows no validation errors when first opened", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Alias is required")).not.toBeInTheDocument();
    expect(screen.queryByText("Hostname is required")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add machine" })).toBeEnabled();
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
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(mockAddHost).not.toHaveBeenCalled();
    expect(screen.getByText("Alias is required")).toBeInTheDocument();
    expect(screen.getByText("Hostname is required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add machine" })).toBeDisabled();

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    expect(screen.getByRole("button", { name: "Add machine" })).toBeEnabled();
  });

  it("clears revealed errors when the dialog is closed and reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add machine" }));
    expect(screen.getByText("Alias is required")).toBeInTheDocument();

    rerender(<SshHostDialog open={false} onOpenChange={vi.fn()} />);
    rerender(<SshHostDialog open onOpenChange={vi.fn()} />);

    expect(screen.queryByText("Alias is required")).not.toBeInTheDocument();
    expect(screen.queryByText("Hostname is required")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add machine" })).toBeEnabled();
  });

  it("shows an error for a duplicate alias and refuses to submit it", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);

    await user.type(screen.getByLabelText("Alias"), "prod");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");

    expect(screen.getByText("Alias is already registered")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add machine" }));
    expect(mockAddHost).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add machine" })).toBeDisabled();
  });

  it("calls addHost with the trimmed form values on submit in add mode", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(mockAddHost).toHaveBeenCalledWith({
      alias: "lab",
      hostname: "10.0.0.2",
      user: undefined,
      port: 2222,
      source: "manual",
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
      source: "manual",
    });
    expect(mockAddHost).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("persists a validated identity file", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Identity file"), "  /keys/lab  ");
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(mockValidateIdentity).toHaveBeenCalledWith("/keys/lab");
    expect(mockAddHost).toHaveBeenCalledWith(expect.objectContaining({ alias: "lab", identityFile: "/keys/lab" }));
  });

  it("refuses to save an identity file that fails validation and shows why", async () => {
    mockValidateIdentity.mockRejectedValue("No such file: /keys/missing");
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Identity file"), "/keys/missing");
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(await screen.findByText("No such file: /keys/missing")).toBeInTheDocument();
    expect(mockAddHost).not.toHaveBeenCalled();
  });

  it("validates the identity file on blur", async () => {
    mockValidateIdentity.mockRejectedValue("Not a file: /keys");
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Identity file"), "/keys");
    await user.tab();
    expect(await screen.findByText("Not a file: /keys")).toBeInTheDocument();
  });

  it("disables Test connection with a reason until an alias is entered", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Test connection" })).toBeDisabled();
    expect(screen.getByText("Enter an alias to test it")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Alias"), "lab");
    expect(screen.getByRole("button", { name: "Test connection" })).toBeEnabled();
  });

  it("tests the alias with the typed identity file and the default agent's binary, then shows each check", async () => {
    mockTestSshConnection.mockResolvedValue({
      identity: { status: "pass", detail: "Key file found" },
      connection: { status: "pass", detail: "Authenticated without a prompt" },
      agent: { status: "fail", detail: "`claude` isn't on PATH in the login shell" },
    });
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Identity file"), "/keys/lab");
    await user.click(screen.getByRole("button", { name: "Test connection" }));

    expect(mockTestSshConnection).toHaveBeenCalledWith(
      { alias: "lab", hostname: undefined, user: undefined, port: undefined, identityFile: "/keys/lab", source: "manual" },
      "claude",
    );
    const results = await screen.findByRole("list", { name: "Connection test results" });
    expect(results).toHaveTextContent("Identity file passed");
    expect(results).toHaveTextContent("SSH connection passed");
    expect(results).toHaveTextContent("claude on PATH failed");
    expect(results).toHaveTextContent("`claude` isn't on PATH in the login shell");
  });

  it("still saves after a failed test", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("me@prod: Permission denied (publickey).")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add machine" }));
    expect(mockAddHost).toHaveBeenCalledWith(expect.objectContaining({ alias: "lab" }));
  });

  it("clears a test result once the alias changes", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByRole("list", { name: "Connection test results" });

    await user.type(screen.getByLabelText("Alias"), "2");
    expect(screen.queryByRole("list", { name: "Connection test results" })).not.toBeInTheDocument();
  });

  it("shows the error when the test itself can't run", async () => {
    mockTestSshConnection.mockRejectedValue("Invalid agent binary name: x");
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Invalid agent binary name: x")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeEnabled();
  });

  it("pre-fills the identity file in edit mode", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} host={PROD_WITH_KEY} />);
    expect(screen.getByLabelText("Identity file")).toHaveValue("/keys/prod");
  });

  it("persists a changed identity file in edit mode", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={PROD_WITH_KEY} />);
    await user.clear(screen.getByLabelText("Identity file"));
    await user.type(screen.getByLabelText("Identity file"), "/keys/new");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(mockUpdateHost).toHaveBeenCalledWith("prod", expect.objectContaining({ identityFile: "/keys/new" }));
  });

  it("drops a cleared identity file in edit mode", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={PROD_WITH_KEY} />);
    await user.clear(screen.getByLabelText("Identity file"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(mockValidateIdentity).not.toHaveBeenCalled();
    expect(mockUpdateHost).toHaveBeenCalledWith("prod", expect.objectContaining({ identityFile: undefined }));
  });

  it("treats a whitespace-only identity file as none", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Identity file"), "   ");
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(mockValidateIdentity).not.toHaveBeenCalled();
    expect(mockAddHost).toHaveBeenCalledWith(expect.objectContaining({ alias: "lab", identityFile: undefined }));
  });

  it("explains that the test uses the entered fields and falls back to ~/.ssh/config", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(
      await screen.findByText(
        "Connects with the hostname, user and port above; empty fields fall back to ~/.ssh/config for the alias.",
      ),
    ).toBeInTheDocument();
  });

  it("tests the hostname, user and port entered in the dialog", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), " 10.0.0.2 ");
    await user.type(screen.getByLabelText("User"), "deploy");
    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: "Test connection" }));

    expect(mockTestSshConnection).toHaveBeenCalledWith(
      { alias: "lab", hostname: "10.0.0.2", user: "deploy", port: 2222, identityFile: undefined, source: "manual" },
      "claude",
    );
  });

  it("won't test while the hostname, user or port is invalid", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    const testButton = screen.getByRole("button", { name: "Test connection" });

    await user.type(screen.getByLabelText("Port"), "0");
    expect(testButton).toBeDisabled();
    expect(screen.getByText("Fix the hostname, user or port to test it")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Port"));
    expect(testButton).toBeEnabled();

    await user.type(screen.getByLabelText("User"), "a b");
    expect(testButton).toBeDisabled();
    await user.clear(screen.getByLabelText("User"));

    await user.type(screen.getByLabelText("Hostname"), "-oProxyCommand=x");
    expect(testButton).toBeDisabled();
    expect(mockTestSshConnection).not.toHaveBeenCalled();
  });

  it("clears a test result once the hostname, user or port changes", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    for (const field of ["Hostname", "User", "Port"]) {
      await user.click(screen.getByRole("button", { name: "Test connection" }));
      await screen.findByRole("list", { name: "Connection test results" });
      await user.type(screen.getByLabelText(field), "1");
      expect(screen.queryByRole("list", { name: "Connection test results" })).not.toBeInTheDocument();
    }
  });

  it("keeps Test connection enabled with an empty hostname", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    expect(screen.getByLabelText("Hostname")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Test connection" })).toBeEnabled();
  });

  it("keeps an imported host following ~/.ssh/config while its target is untouched", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const imported = { ...PROD_WITH_KEY, source: "ssh-config" as const };
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={imported} />);
    await user.clear(screen.getByLabelText("Identity file"));
    await user.type(screen.getByLabelText("Identity file"), "/keys/new");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(mockTestSshConnection).toHaveBeenCalledWith(expect.objectContaining({ source: "ssh-config" }), "claude");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mockUpdateHost).toHaveBeenCalledWith(
      "prod",
      expect.objectContaining({ source: "ssh-config", identityFile: "/keys/new" }),
    );
  });

  it("notes that an untouched imported host follows ~/.ssh/config, until a field is edited", async () => {
    const note = "Follows ~/.ssh/config for this alias; edit a field to override.";
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={{ ...PROD_WITH_KEY, source: "ssh-config" }} />);
    expect(screen.getByText(note)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Port"), "2");
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it("omits the 'Connects with the hostname…' footnote after testing an untouched imported host", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={{ ...PROD_WITH_KEY, source: "ssh-config" }} />);
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByRole("list", { name: "Connection test results" });
    expect(screen.queryByText(/^Connects with the hostname/)).not.toBeInTheDocument();
  });

  it("doesn't show the ~/.ssh/config note for a manual host", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} host={{ ...PROD_WITH_KEY, source: "manual" }} />);
    expect(screen.queryByText("Follows ~/.ssh/config for this alias; edit a field to override.")).not.toBeInTheDocument();
  });

  it("keeps a legacy row's missing source while its target is untouched", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={PROD_WITH_KEY} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mockUpdateHost).toHaveBeenCalledWith("prod", expect.objectContaining({ source: undefined }));
  });

  it.each(["Hostname", "User", "Port"])("turns an imported host manual once its %s is edited", async (field) => {
    const imported = { ...PROD_WITH_KEY, source: "ssh-config" as const };
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} host={imported} />);
    await user.type(screen.getByLabelText(field), "1");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mockUpdateHost).toHaveBeenCalledWith("prod", expect.objectContaining({ source: "manual" }));
  });

  it("shows an invalid user and refuses to save it", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("User"), "me;id");
    await user.click(screen.getByRole("button", { name: "Add machine" }));

    expect(screen.getByText("User can only contain letters, digits, '.', '-', '_' and '@'")).toBeInTheDocument();
    expect(mockAddHost).not.toHaveBeenCalled();
  });

  it("ignores a test result that resolves after the alias changed", async () => {
    const pending = deferred<typeof FAILED_TEST>();
    mockTestSshConnection.mockReturnValue(pending.promise);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await user.type(screen.getByLabelText("Alias"), "2");

    await act(async () => pending.resolve(FAILED_TEST));
    expect(screen.queryByRole("list", { name: "Connection test results" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test connection" })).toHaveTextContent("Test connection");
  });

  it("clears the test result and identity error once the identity file changes", async () => {
    mockTestSshConnection.mockResolvedValue(FAILED_TEST);
    mockValidateIdentity.mockRejectedValue("No such file: /keys/a");
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Identity file"), "/keys/a");
    await user.tab();
    expect(await screen.findByText("No such file: /keys/a")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByRole("list", { name: "Connection test results" });

    await user.type(screen.getByLabelText("Identity file"), "b");
    expect(screen.queryByText("No such file: /keys/a")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Connection test results" })).not.toBeInTheDocument();
  });

  it("ignores an identity check that fails after the path changed", async () => {
    const pending = deferred<void>();
    mockValidateIdentity.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Identity file"), "/keys/a");
    await user.tab();
    await user.type(screen.getByLabelText("Identity file"), "b");

    await act(async () => pending.reject("No such file: /keys/a"));
    expect(screen.queryByText("No such file: /keys/a")).not.toBeInTheDocument();
  });
});
