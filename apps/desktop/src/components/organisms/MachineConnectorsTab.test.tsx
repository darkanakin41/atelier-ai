import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MachineConnectorsTab } from "./MachineConnectorsTab";
import { emptyConnector, type InstalledConnector } from "@/lib/connectors";
import type { ConnectorRow } from "@/lib/connectorRows";
import type { DriftItem } from "@/lib/profileDrift";

const PLAYWRIGHT = { ...emptyConnector(), name: "playwright", command: "npx", args: ["@playwright/mcp@latest"] };
const CONTEXT7: InstalledConnector = {
  name: "context7",
  transport: "http",
  command: null,
  args: [],
  url: "https://mcp.context7.com/mcp",
  envKeys: [],
  headerKeys: [],
  signedIn: null,
  hasCredential: false,
};
const MISSING: DriftItem = {
  kind: "connector",
  state: "missing",
  connector: PLAYWRIGHT,
  accounts: [{ configDir: "", replace: false }],
  fields: [],
  claudeVersion: null,
  blocked: null,
};
const EXTRA: Extract<DriftItem, { kind: "connector-extra" }> = {
  kind: "connector-extra",
  installed: CONTEXT7,
  configDirs: [""],
  inCatalog: true,
};
const ROWS: ConnectorRow[] = [
  { name: "playwright", transport: "stdio", target: "npx @playwright/mcp@latest", auth: "none", status: "missing", detail: "Missing in 1 of 1 account", item: MISSING },
  { name: "context7", transport: "http", target: CONTEXT7.url!, auth: null, status: "extra", detail: "In 1 of 1 account · not in profile", item: EXTRA },
];

function setup(props: Partial<Parameters<typeof MachineConnectorsTab>[0]> = {}) {
  const handlers = { onRecheck: vi.fn(), onSync: vi.fn(), onAddToProfile: vi.fn(), onRemove: vi.fn() };
  render(
    <MachineConnectorsTab
      machineName="forge"
      status="ready"
      accounts={[{ configDir: "", servers: [CONTEXT7], error: null }]}
      rows={ROWS}
      secrets={{}}
      hasProfile
      busy={false}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, user: userEvent.setup() };
}

describe("MachineConnectorsTab", () => {
  it("syncs a missing connector and offers Add to profile and Remove for an extra", async () => {
    const { onSync, onAddToProfile, onRemove, user } = setup();
    const playwright = screen.getByRole("row", { name: /playwright/ });
    expect(playwright).toHaveTextContent("Missing in 1 of 1 account");
    await user.click(within(playwright).getByRole("button", { name: "Sync playwright" }));
    expect(onSync).toHaveBeenCalledWith(MISSING);

    await user.click(screen.getByRole("button", { name: "Add context7 to the profile" }));
    expect(onAddToProfile).toHaveBeenCalledWith(EXTRA);
    await user.click(screen.getByRole("button", { name: "Remove context7 from forge" }));
    expect(onRemove).toHaveBeenCalledWith(EXTRA);
  });

  it("offers no Remove for a connector Atelier doesn't know, and no Sync while a sync runs", () => {
    setup({ busy: true, rows: [ROWS[0], { ...ROWS[1], item: { ...EXTRA, inCatalog: false } }] });
    expect(screen.getByRole("button", { name: "Sync playwright" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Remove context7/ })).not.toBeInTheDocument();
  });

  it("shows an empty machine, and the accounts it could not read", () => {
    setup({
      rows: [],
      accounts: [
        { configDir: "", servers: [], error: null },
        { configDir: "/home/dev/.claude-work", servers: [], error: ".claude.json is not JSON" },
      ],
    });
    expect(screen.getByText("No connector on forge, and its profile lists none. Add some in Profiles.")).toBeInTheDocument();
    expect(screen.getByText("Couldn't read /home/dev/.claude-work: .claude.json is not JSON")).toBeInTheDocument();
    expect(screen.getByText(/user-scope servers of 1 Claude account on forge/)).toBeInTheDocument();
  });

  it("shows a failed read and rechecks", async () => {
    const { onRecheck, user } = setup({ status: "error", error: "Connection timed out", rows: [], accounts: [] });
    expect(screen.getByText("Couldn't read the connectors on forge: Connection timed out")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(onRecheck).toHaveBeenCalled();
  });
});
