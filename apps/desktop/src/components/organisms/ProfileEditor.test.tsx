import { describe, it, expect, vi, beforeAll } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { ProfileEditor } from "./ProfileEditor";
import type { MachineProfile } from "@/lib/machineProfiles";
import { emptyConnector, type ConnectorDefinition } from "@/lib/connectors";

const ipc = vi.hoisted(() => ({ connectorSecretsStatus: vi.fn() }));
vi.mock("@/lib/connectorIpc", () => ipc);

const WORKSTATION: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "Daily driver",
  agents: [{ agentId: "claude", rule: { kind: "latest" } }],
  connectors: [{ name: "github" }],
};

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

function setup(props: Partial<Parameters<typeof ProfileEditor>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onSaveConnector = vi.fn().mockResolvedValue(undefined);
  const onSaveConnectorSecrets = vi.fn().mockResolvedValue(undefined);
  const onDelete = vi.fn();
  ipc.connectorSecretsStatus.mockResolvedValue({ GITHUB_TOKEN: "stored" });
  render(
    <ProfileEditor
      profile={WORKSTATION}
      others={[WORKSTATION]}
      machineNames={["This machine", "forge"]}
      catalog={[GITHUB, SENTRY]}
      onSave={onSave}
      onSaveConnector={onSaveConnector}
      onSaveConnectorSecrets={onSaveConnectorSecrets}
      onDelete={onDelete}
      {...props}
    />,
  );
  return { onSave, onSaveConnector, onSaveConnectorSecrets, onDelete, user: userEvent.setup() };
}

describe("ProfileEditor", () => {
  it("shows the profile, who uses it and the command each agent installs with", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Workstation" })).toBeInTheDocument();
    expect(screen.getByText("Used by This machine and forge")).toBeInTheDocument();
    const claude = screen.getByRole("row", { name: /Claude Code/ });
    expect(within(claude).getByText("curl -fsSL https://claude.ai/install.sh | bash")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
  });

  it("pins an agent, marks the change and saves it", async () => {
    const { onSave, user } = setup();
    await user.click(screen.getByRole("combobox", { name: "Claude Code version rule" }));
    await user.click(screen.getByRole("option", { name: "Pinned" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pin Claude Code to a version such as 2.1.40");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();

    await user.type(screen.getByLabelText("Claude Code pinned version"), "2.1.40");
    expect(screen.getByText("changed")).toBeInTheDocument();
    expect(screen.getByText(/1 unsaved change\. Saving changes what This machine and forge should have/)).toBeInTheDocument();
    expect(screen.getByText(/turns off its auto-updater/)).toBeInTheDocument();
    expect(screen.getByText("curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(onSave).toHaveBeenCalledWith({
      ...WORKSTATION,
      agents: [{ agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } }],
    });
  });

  it("marks an agent without a recipe as a manual install", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add agent" }));
    await user.click(screen.getByRole("menuitem", { name: "Codex" }));
    expect(within(screen.getByRole("row", { name: /Codex/ })).getByText("Manual: npm install -g @openai/codex")).toBeInTheDocument();
  });

  it("adds and removes agents, and discards the draft", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add agent" }));
    await user.click(screen.getByRole("menuitem", { name: "OpenCode" }));
    expect(screen.getByRole("row", { name: /OpenCode/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Claude Code" }));
    expect(screen.queryByRole("row", { name: /Claude Code/ })).not.toBeInTheDocument();
    expect(screen.getByText(/2 unsaved changes/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("row", { name: /Claude Code/ })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /OpenCode/ })).not.toBeInTheDocument();
  });

  it("refuses a name another profile has", async () => {
    const { user } = setup({ others: [WORKSTATION, { ...WORKSTATION, id: "p2", name: "Runner" }] });
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "runner");
    expect(screen.getByRole("alert")).toHaveTextContent("Another profile is already called runner");
  });

  it("offers to delete the profile", async () => {
    const { onDelete, user } = setup();
    await user.click(screen.getByRole("button", { name: "More actions for Workstation" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete profile" }));
    expect(onDelete).toHaveBeenCalled();
  });

  it("lists the profile's connectors with where their secrets live, never a value", () => {
    setup();
    const github = screen.getByRole("row", { name: /github/ });
    expect(within(github).getByTitle("npx -y @modelcontextprotocol/server-github")).toHaveTextContent("stdio · npx -y @modelcontextprotocol/server-github");
    expect(within(github).getByText("GITHUB_TOKEN · keychain")).toBeInTheDocument();
  });

  it("adds a connector from the catalog and marks it", async () => {
    const { onSave, user } = setup();
    await user.click(screen.getByRole("button", { name: "Add from catalog" }));
    await user.click(screen.getByRole("menuitem", { name: "sentry" }));
    const sentry = screen.getByRole("row", { name: /sentry/ });
    expect(within(sentry).getByText("OAuth · per machine")).toBeInTheDocument();
    expect(within(sentry).getByText("added")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(onSave).toHaveBeenCalledWith({ ...WORKSTATION, connectors: [{ name: "github" }, { name: "sentry" }] });
  });

  it("removes a connector from the profile, saying it stays installed", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Remove github from the profile" }));
    expect(screen.queryByRole("row", { name: /github/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Removing one from the profile leaves it installed/)).toBeInTheDocument();
  });

  it("creates a catalog entry with its secret and adds it to the profile", async () => {
    const { onSaveConnector, onSaveConnectorSecrets, user } = setup();
    await user.click(screen.getByRole("button", { name: "Add from catalog" }));
    await user.click(screen.getByRole("menuitem", { name: "New connector…" }));
    const dialog = screen.getByRole("dialog", { name: "New connector" });
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await user.type(within(dialog).getByLabelText("Command"), "npx");
    await user.type(within(dialog).getByLabelText("Arguments, one per line"), "-y{Enter}linear-mcp");
    await user.click(within(dialog).getByRole("combobox", { name: "Auth" }));
    await user.click(screen.getByRole("option", { name: "Secrets" }));
    await user.type(within(dialog).getByLabelText("Variable name"), "LINEAR_KEY");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a value for LINEAR_KEY");
    await user.type(within(dialog).getByLabelText("Value of LINEAR_KEY"), "lin_secret");
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));
    const linear = {
      ...emptyConnector(),
      name: "linear",
      command: "npx",
      args: ["-y", "linear-mcp"],
      envVars: ["LINEAR_KEY"],
      auth: "secret",
    };
    expect(onSaveConnector).toHaveBeenCalledWith(linear);
    expect(onSaveConnectorSecrets).toHaveBeenCalledWith(linear, { LINEAR_KEY: "lin_secret" }, []);
    expect(screen.getByRole("row", { name: /linear/ })).toBeInTheDocument();
  });

  it("edits a catalog entry and keeps a stored secret when its value is left empty", async () => {
    const { onSaveConnector, onSaveConnectorSecrets, user } = setup();
    await user.click(screen.getByRole("button", { name: "Edit github" }));
    const dialog = screen.getByRole("dialog", { name: "Edit github" });
    expect(within(dialog).getByLabelText("Name")).toBeDisabled();
    expect(await within(dialog).findByPlaceholderText("Stored in the keychain")).toHaveValue("");
    await user.click(within(dialog).getByRole("button", { name: "Save connector" }));
    expect(onSaveConnector).toHaveBeenCalledWith(GITHUB);
    expect(onSaveConnectorSecrets).toHaveBeenCalledWith(GITHUB, {}, []);
  });

  it("adds a new connector to the profile once its catalog entry is saved, even if storing its secrets fails", async () => {
    const { user } = setup({ onSaveConnectorSecrets: vi.fn().mockRejectedValue(new Error("The keychain is locked")) });
    await user.click(screen.getByRole("button", { name: "Add from catalog" }));
    await user.click(screen.getByRole("menuitem", { name: "New connector…" }));
    const dialog = screen.getByRole("dialog", { name: "New connector" });
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await user.type(within(dialog).getByLabelText("Command"), "npx");
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("couldn't store its secrets");
    expect(screen.getByRole("row", { name: /linear/, hidden: true })).toBeInTheDocument();
  });
});
