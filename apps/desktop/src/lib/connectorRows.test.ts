import { describe, it, expect } from "vitest";
import { emptyConnector, type AccountConnectors, type ConnectorDefinition, type InstalledConnector } from "@/lib/connectors";
import type { MachineProfile } from "@/lib/machineProfiles";
import type { DriftItem } from "@/lib/profileDrift";
import { connectorRows } from "./connectorRows";

const playwright: ConnectorDefinition = { ...emptyConnector(), name: "playwright", command: "npx", args: ["@playwright/mcp@latest"] };
const sentry: ConnectorDefinition = {
  ...emptyConnector(),
  name: "sentry",
  transport: "http",
  url: "https://mcp.sentry.dev/mcp",
  auth: "oauth",
};
const github: ConnectorDefinition = { ...playwright, name: "github", envVars: ["GITHUB_TOKEN"], auth: "secret" };

const installedTool: InstalledConnector = {
  name: "local-tool",
  transport: "stdio",
  command: "node",
  args: ["tool.js"],
  url: null,
  envKeys: [],
  headerKeys: [],
  signedIn: null,
  hasCredential: false,
};

const profile: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "",
  agents: [],
  connectors: [{ name: "playwright" }, { name: "sentry" }, { name: "github" }, { name: "gone" }],
};

const accounts: AccountConnectors[] = [
  { configDir: "", servers: [installedTool], error: null },
  { configDir: "/w", servers: [], error: null },
];

describe("connectorRows", () => {
  it("lists the profile's connectors with their state, then the extras", () => {
    const items: DriftItem[] = [
      {
        kind: "connector",
        state: "missing",
        connector: playwright,
        accounts: [{ configDir: "/w", replace: false }],
        fields: [],
        claudeVersion: null,
        blocked: null,
      },
      {
        kind: "connector",
        state: "differs",
        connector: github,
        accounts: [{ configDir: "", replace: true }],
        fields: ["arguments"],
        claudeVersion: "2.1.40",
        blocked: "Update Claude Code first",
      },
      { kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] },
      { kind: "connector-extra", installed: installedTool, configDirs: [""], inCatalog: false },
    ];
    expect(connectorRows(profile, [playwright, sentry, github], items, accounts)).toEqual([
      {
        name: "playwright",
        transport: "stdio",
        target: "npx @playwright/mcp@latest",
        auth: "none",
        status: "missing",
        detail: "Missing in 1 of 2 accounts",
        item: items[0],
      },
      {
        name: "sentry",
        transport: "http",
        target: "https://mcp.sentry.dev/mcp",
        auth: "oauth",
        status: "sign-in",
        detail: "Not signed in, in 1 of 2 accounts. Run /mcp in Claude Code.",
        item: items[2],
      },
      {
        name: "github",
        transport: "stdio",
        target: "npx @playwright/mcp@latest",
        auth: "secret",
        status: "blocked",
        detail: "Update Claude Code first",
        item: items[1],
      },
      {
        name: "local-tool",
        transport: "stdio",
        target: "node tool.js",
        auth: null,
        status: "extra",
        detail: "In 1 of 2 accounts · not in profile",
        item: items[3],
      },
    ]);
  });

  it("marks a connector with no difference as in sync in every account", () => {
    const rows = connectorRows({ ...profile, connectors: [{ name: "playwright" }] }, [playwright], [], accounts);
    expect(rows[0]).toMatchObject({ status: "in-sync", detail: "In all 2 accounts" });
  });

  it("names the differing fields", () => {
    const item: DriftItem = {
      kind: "connector",
      state: "differs",
      connector: playwright,
      accounts: [{ configDir: "", replace: true }],
      fields: ["arguments", "secrets"],
      claudeVersion: null,
      blocked: null,
    };
    const rows = connectorRows({ ...profile, connectors: [{ name: "playwright" }] }, [playwright], [item], accounts);
    expect(rows[0]).toMatchObject({ status: "differs", detail: "Differs in arguments, secrets, in 1 of 2 accounts" });
  });

  it("lists what is installed when the machine has no profile", () => {
    expect(connectorRows(undefined, [], [], accounts)).toEqual([
      {
        name: "local-tool",
        transport: "stdio",
        target: "node tool.js",
        auth: null,
        status: "installed",
        detail: "In 1 of 2 accounts",
      },
    ]);
  });
});
