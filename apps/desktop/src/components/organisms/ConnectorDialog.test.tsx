import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { ConnectorDialog } from "./ConnectorDialog";
import { emptyConnector, type ConnectorDefinition } from "@/lib/connectors";

const ipc = vi.hoisted(() => ({ connectorSecretsStatus: vi.fn() }));
vi.mock("@/lib/connectorIpc", () => ipc);

const GITHUB: ConnectorDefinition = {
  ...emptyConnector(),
  name: "github",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-github"],
  envVars: ["GITHUB_TOKEN"],
  auth: "secret",
};
const SENTRY: ConnectorDefinition = {
  ...emptyConnector(),
  name: "sentry",
  transport: "http",
  url: "https://mcp.sentry.dev/mcp",
  auth: "oauth",
};

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  ipc.connectorSecretsStatus.mockReset();
  ipc.connectorSecretsStatus.mockResolvedValue({ GITHUB_TOKEN: "stored" });
});

function setup(props: Partial<Parameters<typeof ConnectorDialog>[0]> = {}) {
  const onSave = props.onSave ?? vi.fn().mockResolvedValue(undefined);
  const onSaveSecrets = props.onSaveSecrets ?? vi.fn().mockResolvedValue(undefined);
  const onOpenChange = vi.fn();
  const ui = (catalog: ConnectorDefinition[]) => (
    <ConnectorDialog
      open
      onOpenChange={onOpenChange}
      catalog={catalog}
      onSave={onSave}
      onSaveSecrets={onSaveSecrets}
      {...props}
    />
  );
  const { rerender } = render(ui([GITHUB, SENTRY]));
  const dialog = screen.getByRole("dialog");
  function expectSaved(connector: ConnectorDefinition, values: Record<string, string>, removed: string[]) {
    expect(onSave).toHaveBeenCalledWith(connector);
    expect(onSaveSecrets).toHaveBeenCalledWith(connector, values, removed);
  }
  return {
    onSave,
    onSaveSecrets,
    expectSaved,
    onOpenChange,
    dialog,
    setCatalog: (catalog: ConnectorDefinition[]) => rerender(ui(catalog)),
    user: userEvent.setup(),
  };
}

async function choose(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, field: string, option: string) {
  await user.click(within(dialog).getByRole("combobox", { name: field }));
  await user.click(screen.getByRole("option", { name: option }));
}

describe("ConnectorDialog", () => {
  it("adds an http connector with its secret headers", async () => {
    const { expectSaved, onOpenChange, dialog, user } = setup();
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await choose(user, dialog, "Transport", "http");
    expect(within(dialog).queryByLabelText("Command")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("URL"), "https://mcp.linear.app/mcp");
    await choose(user, dialog, "Auth", "Secrets");
    await user.type(within(dialog).getByLabelText("Header name"), "Authorization");
    await user.type(within(dialog).getByLabelText("Value of Authorization"), "Bearer abc");
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));
    expectSaved(
      {
        ...emptyConnector(),
        name: "linear",
        transport: "http",
        url: "https://mcp.linear.app/mcp",
        headers: ["Authorization"],
        auth: "secret",
      },
      { Authorization: "Bearer abc" },
      [],
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("adds an http connector with OAuth and explains the per-machine sign-in", async () => {
    const { expectSaved, dialog, user } = setup();
    await user.type(within(dialog).getByLabelText("Name"), "notion");
    await choose(user, dialog, "Transport", "http");
    await user.type(within(dialog).getByLabelText("URL"), "https://mcp.notion.com/mcp");
    await choose(user, dialog, "Auth", "OAuth");
    expect(within(dialog).getByText(/you sign in once per machine with \/mcp/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));
    expectSaved(
      { ...emptyConnector(), name: "notion", transport: "http", url: "https://mcp.notion.com/mcp", auth: "oauth" },
      {},
      [],
    );
  });

  it("turns OAuth into no auth when the transport switches to stdio", async () => {
    const { expectSaved, dialog, user } = setup({ initial: SENTRY });
    await choose(user, dialog, "Transport", "stdio");
    expect(within(dialog).getByRole("combobox", { name: "Auth" })).toHaveTextContent("None");
    expect(within(dialog).queryByText(/sign in once per machine/)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Command"), "sentry-mcp");
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expectSaved({ ...emptyConnector(), name: "sentry", command: "sentry-mcp" }, {}, []);
  });

  it("shows the draft error and disables submit for an invalid URL", async () => {
    const { onSave, dialog, user } = setup();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await choose(user, dialog, "Transport", "http");
    await user.type(within(dialog).getByLabelText("URL"), "ftp://example.com");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The URL must start with https:// or http://");
    const submit = within(dialog).getByRole("button", { name: "Add connector" });
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("asks for a secret value the keychain does not hold and disables submit", async () => {
    const { dialog, user } = setup({ initial: GITHUB });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await user.click(within(dialog).getByRole("button", { name: "Add variable" }));
    await user.type(within(dialog).getAllByLabelText("Variable name")[1], "EXTRA_TOKEN");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for EXTRA_TOKEN");
    expect(within(dialog).getByRole("button", { name: "Save connector" })).toBeDisabled();
  });

  it("stores no secret and stays open when the catalog save fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("disk full"));
    const { onSaveSecrets, onOpenChange, dialog, user } = setup({ initial: GITHUB, onSave });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("disk full");
    expect(onSaveSecrets).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(within(dialog).getByRole("button", { name: "Save connector" })).toBeEnabled();
  });

  it("saves the catalog entry before its secrets", async () => {
    const order: string[] = [];
    const onSave = vi.fn(async () => void order.push("catalog"));
    const onSaveSecrets = vi.fn(async () => void order.push("secrets"));
    const { dialog, user } = setup({ initial: GITHUB, onSave, onSaveSecrets });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expect(order).toEqual(["catalog", "secrets"]);
  });

  it("keeps a new connector open to enter its secrets again when storing them fails after the catalog save", async () => {
    const onSaveSecrets = vi
      .fn()
      .mockRejectedValueOnce(new Error("The keychain is locked"))
      .mockResolvedValueOnce(undefined);
    const linear = { ...emptyConnector(), name: "linear", command: "npx", envVars: ["LINEAR_KEY"], auth: "secret" as const };
    const { onSave, onOpenChange, dialog, user, setCatalog } = setup({ onSaveSecrets });
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await user.type(within(dialog).getByLabelText("Command"), "npx");
    await choose(user, dialog, "Auth", "Secrets");
    await user.type(within(dialog).getByLabelText("Variable name"), "LINEAR_KEY");
    await user.type(within(dialog).getByLabelText("Value of LINEAR_KEY"), "lin_secret");
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Saved linear, but couldn't store its secrets: The keychain is locked",
    );
    expect(onSave).toHaveBeenCalledWith(linear);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(within(dialog).getByLabelText("Name")).toBeDisabled();

    setCatalog([GITHUB, SENTRY, linear]);
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));
    expect(onSaveSecrets).toHaveBeenLastCalledWith(linear, { LINEAR_KEY: "lin_secret" }, []);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("removes a secret row and drops its name from the keychain on save", async () => {
    const { expectSaved, dialog, user } = setup({ initial: GITHUB });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await user.click(within(dialog).getByRole("button", { name: "Add variable" }));
    await user.type(within(dialog).getAllByLabelText("Variable name")[1], "GH_TOKEN");
    await user.type(within(dialog).getByLabelText("Value of GH_TOKEN"), "ghp_new");
    await user.click(within(dialog).getByRole("button", { name: "Remove GITHUB_TOKEN" }));
    expect(within(dialog).queryByDisplayValue("GITHUB_TOKEN")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expectSaved({ ...GITHUB, envVars: ["GH_TOKEN"] }, { GH_TOKEN: "ghp_new" }, ["GITHUB_TOKEN"]);
  });

  it("treats secrets as not stored when the keychain status cannot be read", async () => {
    ipc.connectorSecretsStatus.mockRejectedValue(new Error("no keychain"));
    const { dialog } = setup({ initial: GITHUB });
    await vi.waitFor(() => expect(ipc.connectorSecretsStatus).toHaveBeenCalledWith(GITHUB));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for GITHUB_TOKEN");
    expect(within(dialog).getByLabelText("Value of GITHUB_TOKEN")).toHaveAttribute("placeholder", "Value");
    expect(within(dialog).getByRole("button", { name: "Save connector" })).toBeDisabled();
  });

  it("says where sync writes the secret values when the connector has secrets", () => {
    const { dialog } = setup({ initial: GITHUB });
    expect(
      within(dialog).getByText(
        "Sync writes the values in plain text into each Claude account's .claude.json on the target machine.",
      ),
    ).toBeInTheDocument();
  });

  it("does not show the secret disclosure without secrets", () => {
    const { dialog } = setup({ initial: SENTRY });
    expect(within(dialog).queryByText(/\.claude\.json/)).not.toBeInTheDocument();
  });

  it("asks for every secret again once the command changes, and saves them for the new one", async () => {
    const { expectSaved, dialog, user } = setup({ initial: GITHUB });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await user.clear(within(dialog).getByLabelText("Command"));
    await user.type(within(dialog).getByLabelText("Command"), "bunx");
    expect(within(dialog).getByLabelText("Value of GITHUB_TOKEN")).toHaveAttribute("placeholder", "Enter again for this server");
    expect(within(dialog).getByText(/The command or URL changed: enter each secret again/)).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for GITHUB_TOKEN");
    expect(within(dialog).getByRole("button", { name: "Save connector" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Value of GITHUB_TOKEN"), "ghp_again");
    expect(within(dialog).queryByText(/The command or URL changed/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expectSaved({ ...GITHUB, command: "bunx" }, { GITHUB_TOKEN: "ghp_again" }, []);
  });

  it("asks for a secret again once the arguments are reordered", async () => {
    const { dialog, user } = setup({ initial: GITHUB });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    const args = within(dialog).getByLabelText("Arguments, one per line");
    await user.clear(args);
    await user.type(args, "@modelcontextprotocol/server-github{Enter}-y");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for GITHUB_TOKEN");
  });

  it("shows a secret saved for another target as one to enter again", async () => {
    ipc.connectorSecretsStatus.mockResolvedValue({ GITHUB_TOKEN: "unbound" });
    const { dialog } = setup({ initial: GITHUB });
    expect(await within(dialog).findByPlaceholderText("Enter again for this server")).toHaveValue("");
    expect(within(dialog).getByText(/saved for another command or URL, or by an older Atelier/)).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for GITHUB_TOKEN");
  });

  it("keeps stored header secrets when an http server switches to sse on the same URL", async () => {
    const api: ConnectorDefinition = { ...SENTRY, name: "api", headers: ["Authorization"], auth: "secret" };
    ipc.connectorSecretsStatus.mockResolvedValue({ Authorization: "stored" });
    const { expectSaved, dialog, user } = setup({ initial: api });
    await within(dialog).findByPlaceholderText("Stored in the keychain");
    await choose(user, dialog, "Transport", "sse");
    expect(within(dialog).getByLabelText("Value of Authorization")).toHaveAttribute("placeholder", "Stored in the keychain");
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expectSaved({ ...api, transport: "sse" }, {}, []);
  });
});
