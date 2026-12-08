import { describe, it, expect } from "vitest";
import type { AgentId } from "@/lib/agents";
import { machineAgentRows } from "@/lib/machineAgents";
import type { MachineProfile } from "@/lib/machineProfiles";
import { emptyConnector, type AccountConnectors, type ConnectorDefinition, type InstalledConnector } from "@/lib/connectors";
import {
  computeDrift,
  connectorStepRequest,
  driftRowText,
  driftSteps,
  isFixable,
  reviewNote,
  stepDetail,
  stepRequest,
  updateStep,
  type DriftItem,
} from "./profileDrift";

function rows(installed: Record<string, string | null>) {
  return machineAgentRows({
    os: null,
    arch: null,
    agents: Object.entries(installed).map(([binary, version]) => ({ binary, path: `/bin/${binary}`, version })),
  });
}

function profile(agents: MachineProfile["agents"], connectors: string[] = []): MachineProfile {
  return { id: "p1", name: "Workstation", description: "", agents, connectors: connectors.map((name) => ({ name })) };
}

const base = { platform: "posix" as const, accountDirs: [""], autoUpdater: {}, catalog: [] };

describe("computeDrift", () => {
  it("has nothing to compare without a profile", () => {
    expect(computeDrift({ ...base, profile: undefined, agents: rows({}) })).toEqual([]);
  });

  it("is in sync when every agent is installed and Latest or Stable", () => {
    const p = profile([
      { agentId: "claude", rule: { kind: "latest" } },
      { agentId: "opencode", rule: { kind: "latest" } },
    ]);
    expect(computeDrift({ ...base, profile: p, agents: rows({ claude: "2.1.40", opencode: "0.15.2" }) })).toEqual([]);
    const stable = profile([{ agentId: "claude", rule: { kind: "stable" } }]);
    expect(computeDrift({ ...base, profile: stable, agents: rows({ claude: "2.1.1" }) })).toEqual([]);
  });

  it("reports a missing agent, marking one Atelier cannot install here as manual", () => {
    const p = profile([
      { agentId: "claude", rule: { kind: "latest" } },
      { agentId: "opencode", rule: { kind: "latest" } },
    ]);
    expect(computeDrift({ ...base, profile: p, agents: rows({}) })).toEqual([
      { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false },
      { kind: "missing", agentId: "opencode", rule: { kind: "latest" }, manual: false },
    ]);
    expect(computeDrift({ ...base, platform: "windows", profile: p, agents: rows({ claude: "2.1.40" }) })).toEqual([
      { kind: "missing", agentId: "opencode", rule: { kind: "latest" }, manual: true },
    ]);
  });

  it("reports a pinned agent on another or an unreadable version", () => {
    const pin = { kind: "pinned", version: "0.15.2" } as const;
    const p = profile([{ agentId: "opencode", rule: pin }]);
    expect(computeDrift({ ...base, profile: p, agents: rows({ opencode: "0.15.2" }) })).toEqual([]);
    expect(computeDrift({ ...base, profile: p, agents: rows({ opencode: "0.14.0" }) })).toEqual([
      { kind: "version", agentId: "opencode", rule: pin, installed: "0.14.0", manual: false },
    ]);
    expect(computeDrift({ ...base, profile: p, agents: rows({ opencode: null }) })).toEqual([
      { kind: "version", agentId: "opencode", rule: pin, installed: null, manual: false },
    ]);
  });

  it("lists installed agents the profile does not have, after the profile's own items", () => {
    const p = profile([{ agentId: "claude", rule: { kind: "latest" } }]);
    expect(computeDrift({ ...base, profile: p, agents: rows({ codex: "0.46.0", pi: null }) })).toEqual([
      { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false },
      { kind: "extra", agentId: "codex", version: "0.46.0" },
      { kind: "extra", agentId: "pi", version: null },
    ]);
  });

  describe("Claude Code auto-update", () => {
    const pinned = profile([{ agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } }]);
    const agents = rows({ claude: "2.1.40" });

    it("asks to turn it off in each account not known to have it off when Claude Code is pinned", () => {
      expect(
        computeDrift({ ...base, profile: pinned, agents, accountDirs: ["", "/home/dev/.claude-work"], autoUpdater: { "": "user" } }),
      ).toEqual([{ kind: "auto-updater", disable: true, configDirs: ["/home/dev/.claude-work"] }]);
    });

    it("is in sync once every account has it off, whoever turned it off", () => {
      expect(
        computeDrift({ ...base, profile: pinned, agents, accountDirs: ["", "/w"], autoUpdater: { "": "atelier", "/w": "user" } }),
      ).toEqual([]);
    });

    it("asks to turn it back on where Atelier turned it off once Claude Code is not pinned", () => {
      const latest = profile([{ agentId: "claude", rule: { kind: "latest" } }]);
      expect(
        computeDrift({ ...base, profile: latest, agents, accountDirs: ["", "/w"], autoUpdater: { "": "atelier", "/w": "user" } }),
      ).toEqual([{ kind: "auto-updater", disable: false, configDirs: [""] }]);
      const none = profile([]);
      expect(computeDrift({ ...base, profile: none, agents: rows({}), autoUpdater: { "": "atelier" } })).toEqual([
        { kind: "auto-updater", disable: false, configDirs: [""] },
      ]);
    });

    it("leaves accounts that were removed from Atelier alone", () => {
      const latest = profile([{ agentId: "claude", rule: { kind: "latest" } }]);
      expect(
        computeDrift({ ...base, profile: latest, agents, accountDirs: [""], autoUpdater: { "/gone": "atelier" } }),
      ).toEqual([]);
    });
  });
});

describe("isFixable", () => {
  it("fixes what Atelier can install, not manual installs or extras", () => {
    expect(isFixable({ kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false })).toBe(true);
    expect(isFixable({ kind: "missing", agentId: "codex", rule: { kind: "latest" }, manual: true })).toBe(false);
    expect(isFixable({ kind: "extra", agentId: "codex", version: null })).toBe(false);
    expect(isFixable({ kind: "auto-updater", disable: true, configDirs: [""] })).toBe(true);
  });
});

describe("driftSteps", () => {
  const items: DriftItem[] = [
    { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false },
    { kind: "version", agentId: "opencode", rule: { kind: "pinned", version: "0.15.2" }, installed: "0.14.0", manual: false },
    { kind: "version", agentId: "pi", rule: { kind: "pinned", version: "1.0.0" }, installed: null, manual: true },
    { kind: "auto-updater", disable: true, configDirs: ["", "/w"] },
    { kind: "extra", agentId: "codex", version: null },
  ];

  it("turns each fixable item into a step with the exact command, agents first", () => {
    expect(driftSteps(items, "posix")).toEqual([
      {
        id: "agent:claude",
        kind: "agent",
        agentId: "claude",
        action: "install",
        rule: { kind: "latest" },
        title: "Install Claude Code (Latest)",
        command: "curl -fsSL https://claude.ai/install.sh | bash",
      },
      {
        id: "agent:opencode",
        kind: "agent",
        agentId: "opencode",
        action: "install",
        rule: { kind: "pinned", version: "0.15.2" },
        title: "Update OpenCode 0.14.0 → 0.15.2",
        command: "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path --version 0.15.2",
      },
      {
        id: "auto-updater",
        kind: "auto-updater",
        disable: true,
        configDirs: ["", "/w"],
        title: "Turn off Claude Code auto-update",
        command: "Set env.DISABLE_AUTOUPDATER=1 in settings.json of 2 accounts",
      },
    ]);
  });

  it("names an unreadable version and turning auto-update back on", () => {
    const steps = driftSteps(
      [
        { kind: "version", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, installed: null, manual: false },
        { kind: "auto-updater", disable: false, configDirs: [""] },
      ],
      "posix",
    );
    expect(steps.map((s) => [s.title, s.command])).toEqual([
      ["Install Claude Code 2.1.40", "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40"],
      ["Turn Claude Code auto-update back on", "Remove the env.DISABLE_AUTOUPDATER Atelier set in settings.json of 1 account"],
    ]);
  });
});

describe("updateStep", () => {
  it("updates a Latest or Stable agent with its recipe", () => {
    expect(updateStep("claude", { kind: "latest" }, "posix")).toEqual({
      id: "agent:claude",
      kind: "agent",
      agentId: "claude",
      action: "update",
      rule: { kind: "latest" },
      title: "Update Claude Code (Latest)",
      command: "claude update",
    });
  });

  it("is null where Atelier has no installer to run", () => {
    expect(updateStep("opencode", { kind: "latest" }, "windows")).toBeNull();
  });
});

describe("stepRequest", () => {
  it("sends the structured step, never the command", () => {
    const [step] = driftSteps(
      [{ kind: "missing", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, manual: false }],
      "posix",
    );
    expect(step.kind === "agent" && stepRequest(step)).toEqual({
      agent: "claude",
      action: "install",
      rule: "pinned",
      version: "2.1.40",
    });
    const [latest] = driftSteps([{ kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false }], "posix");
    expect(latest.kind === "agent" && stepRequest(latest)).toEqual({
      agent: "claude",
      action: "install",
      rule: "latest",
      version: null,
    });
  });
});

describe("driftRowText", () => {
  it("describes each kind of difference", () => {
    expect(driftRowText({ kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false })).toEqual({
      section: "Agent",
      title: "Claude Code",
      detail: "Not installed · profile wants Latest",
      status: "Missing",
    });
    expect(
      driftRowText({ kind: "version", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, installed: "2.1.31", manual: false }),
    ).toEqual({ section: "Agent", title: "Claude Code", detail: "2.1.31 → 2.1.40", status: "Update" });
    expect(
      driftRowText({ kind: "version", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, installed: null, manual: false }),
    ).toMatchObject({ detail: "Unknown version → 2.1.40" });
    expect(driftRowText({ kind: "extra", agentId: "codex", version: "0.46.0" })).toEqual({
      section: "Agent",
      title: "Codex",
      detail: "Installed 0.46.0 · not in profile",
      status: "Not in profile",
    });
    expect(driftRowText({ kind: "extra", agentId: "pi", version: null }).detail).toBe("Installed · not in profile");
    expect(driftRowText({ kind: "auto-updater", disable: true, configDirs: ["", "/w"] })).toEqual({
      section: "Setting",
      title: "Claude Code auto-update",
      detail: "On in 2 accounts · a pinned version needs it off",
      status: "Auto-update on",
    });
    expect(driftRowText({ kind: "auto-updater", disable: false, configDirs: [""] })).toEqual({
      section: "Setting",
      title: "Claude Code auto-update",
      detail: "Off in 1 account by Atelier · the profile no longer pins Claude Code",
      status: "Auto-update off",
    });
  });
});

const playwright: ConnectorDefinition = {
  ...emptyConnector(),
  name: "playwright",
  command: "npx",
  args: ["@playwright/mcp@latest"],
};
const github: ConnectorDefinition = {
  ...emptyConnector(),
  name: "github",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-github"],
  envVars: ["GITHUB_TOKEN"],
  auth: "secret",
};
const sentry: ConnectorDefinition = {
  ...emptyConnector(),
  name: "sentry",
  transport: "http",
  url: "https://mcp.sentry.dev/mcp",
  auth: "oauth",
};
const catalog = [playwright, github, sentry];

function server(def: ConnectorDefinition, patch: Partial<InstalledConnector> = {}): InstalledConnector {
  return {
    name: def.name,
    transport: def.transport,
    command: def.transport === "stdio" ? def.command : null,
    args: def.transport === "stdio" ? def.args : [],
    url: def.transport === "stdio" ? null : def.url,
    envKeys: def.envVars,
    headerKeys: def.headers,
    signedIn: null,
    hasCredential: false,
    ...patch,
  };
}

function account(configDir: string, servers: InstalledConnector[], error: string | null = null): AccountConnectors {
  return { configDir, servers, error };
}

describe("connector drift", () => {
  const claude = rows({ claude: "2.1.400" });
  const withConnectors = (names: string[]) => profile([{ agentId: "claude", rule: { kind: "latest" } }], names);

  it("has no connector drift until the connectors were read", () => {
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: claude })).toEqual([]);
  });

  it("is in sync when every account has the connector as defined", () => {
    const connectors = [account("", [server(playwright)]), account("/w", [server(playwright)])];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: claude, connectors })).toEqual([]);
  });

  it("reports a connector missing from some accounts, and one that differs, after the agents", () => {
    const connectors = [
      account("", [server(playwright), server(github, { args: ["-y", "old"] })]),
      account("/w", [server(github)]),
    ];
    const p = profile([{ agentId: "opencode", rule: { kind: "latest" } }], ["playwright", "github"]);
    expect(computeDrift({ ...base, catalog, profile: p, agents: claude, connectors })).toEqual([
      { kind: "missing", agentId: "opencode", rule: { kind: "latest" }, manual: false },
      {
        kind: "connector",
        state: "missing",
        connector: playwright,
        accounts: [{ configDir: "/w", replace: false }],
        fields: [],
        claudeVersion: "2.1.400",
        blocked: null,
      },
      {
        kind: "connector",
        state: "differs",
        connector: github,
        accounts: [{ configDir: "", replace: true }],
        fields: ["arguments"],
        claudeVersion: "2.1.400",
        blocked: null,
      },
      { kind: "extra", agentId: "claude", version: "2.1.400" },
    ]);
  });

  it("skips accounts whose config could not be read", () => {
    const connectors = [account("", [server(playwright)]), account("/w", [], ".claude.json is not valid JSON")];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: claude, connectors })).toEqual([]);
  });

  it("ignores a profile entry the catalog no longer has", () => {
    const connectors = [account("", [])];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["gone"]), agents: claude, connectors })).toEqual([]);
  });

  it("asks for sign-in where an OAuth connector is registered without a token", () => {
    const connectors = [
      account("", [server(sentry, { signedIn: false })]),
      account("/w", [server(sentry, { signedIn: true })]),
      account("/m", [server(sentry, { signedIn: null })]),
    ];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["sentry"]), agents: claude, connectors })).toEqual([
      { kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] },
    ]);
  });

  it("lists connectors the profile does not have, once, with the accounts holding them", () => {
    const connectors = [account("", [server(github), server(playwright)]), account("/w", [server(github), server(playwright)])];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: claude, connectors })).toEqual([
      { kind: "connector-extra", installed: server(github), configDirs: ["", "/w"], inCatalog: true },
    ]);
    const unknown = [account("", [server({ ...playwright, name: "local-tool" })])];
    expect(computeDrift({ ...base, catalog, profile: withConnectors([]), agents: claude, connectors: unknown })).toMatchObject([
      { kind: "connector-extra", configDirs: [""], inCatalog: false },
    ]);
  });

  it("blocks a connector with secrets on a Claude Code too old for add-json", () => {
    const connectors = [account("", [])];
    const [item] = computeDrift({
      ...base,
      catalog,
      profile: withConnectors(["github"]),
      agents: rows({ claude: "2.1.40" }),
      connectors,
    });
    expect(item).toMatchObject({ kind: "connector", claudeVersion: "2.1.40", blocked: expect.stringContaining("Update Claude Code") });
    expect(isFixable(item)).toBe(false);
  });

  it("needs Claude Code on the machine, unless the profile installs it first", () => {
    const connectors = [account("", [])];
    const noClaude = profile([], ["playwright"]);
    expect(computeDrift({ ...base, catalog, profile: noClaude, agents: rows({}), connectors })).toMatchObject([
      { kind: "connector", blocked: "Install Claude Code on this machine first" },
    ]);
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: rows({}), connectors })).toMatchObject([
      { kind: "missing", agentId: "claude" },
      { kind: "connector", claudeVersion: null, blocked: null },
    ]);
  });

  it("plans connectors for the pinned Claude Code the same sync puts in place", () => {
    const connectors = [account("", [])];
    const pinned = (version: string) => profile([{ agentId: "claude", rule: { kind: "pinned", version } }], ["github"]);
    const upgraded = computeDrift({ ...base, catalog, profile: pinned("2.1.400"), agents: rows({ claude: "2.1.40" }), connectors });
    expect(upgraded).toMatchObject([
      { kind: "version", agentId: "claude" },
      { kind: "connector", claudeVersion: "2.1.400", blocked: null },
      { kind: "auto-updater" },
    ]);
    const installedOld = computeDrift({ ...base, catalog, profile: pinned("2.1.40"), agents: rows({}), connectors });
    expect(installedOld).toMatchObject([
      { kind: "missing", agentId: "claude" },
      { kind: "connector", claudeVersion: "2.1.40", blocked: expect.stringContaining("Update Claude Code") },
      { kind: "auto-updater" },
    ]);
  });

  it("marks connectors that rely on the pin step, and only while the pin is not installed", () => {
    const connectors = [account("", [])];
    const pinned = profile([{ agentId: "claude", rule: { kind: "pinned", version: "2.1.400" } }], ["playwright"]);
    const [, item] = computeDrift({ ...base, catalog, profile: pinned, agents: rows({ claude: "2.1.40" }), connectors });
    expect(item).toMatchObject({ kind: "connector", claudePin: "2.1.400" });
    expect(driftSteps([item], "posix")[0]).toMatchObject({ kind: "connector", claudePin: "2.1.400" });
    const [inPlace] = computeDrift({ ...base, catalog, profile: pinned, agents: rows({ claude: "2.1.400" }), connectors });
    expect(inPlace).toMatchObject({ kind: "connector", claudeVersion: "2.1.400" });
    expect(inPlace).not.toHaveProperty("claudePin");
  });

  it("blocks replacing an entry with env or header values on a Claude Code too old for add-json", () => {
    const old = rows({ claude: "2.1.40" });
    const keyed = [account("", [server(playwright, { args: ["old"], envKeys: ["API_KEY"] })])];
    const [item] = computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: old, connectors: keyed });
    expect(item).toMatchObject({ kind: "connector", state: "differs", blocked: expect.stringContaining("env or header values") });
    const plain = [account("", [server(playwright, { args: ["old"] })])];
    expect(computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: old, connectors: plain })).toMatchObject([
      { kind: "connector", state: "differs", blocked: null },
    ]);
  });

  it("blocks replacing an entry an older Claude Code could not put back as it was", () => {
    const old = rows({ claude: "2.1.40" });
    const blockedBy = (installed: InstalledConnector, name = installed.name) => {
      const connectors = [account("", [installed])];
      const [item] = computeDrift({ ...base, catalog, profile: withConnectors([name]), agents: old, connectors });
      return item.kind === "connector" ? item.blocked : undefined;
    };
    expect(blockedBy(server(playwright, { transport: "ws", command: null, url: "wss://x" }))).toContain("a kind Atelier doesn't manage");
    expect(blockedBy(server(playwright, { args: ["old"], command: null }))).toContain("a kind Atelier doesn't manage");
    expect(blockedBy(server(sentry, { transport: "sse", url: null }))).toContain("a kind Atelier doesn't manage");
    expect(blockedBy(server(playwright, { args: ["--token", "••••"], hasCredential: true }))).toBe(
      "The playwright entry there now has a credential in its command, arguments or URL, which Claude Code 2.1.40 couldn't put back should the update fail. Update Claude Code, then sync again.",
    );
    expect(blockedBy(server(sentry, { url: "https://mcp.sentry.dev/mcp?key=••••", hasCredential: true }))).toContain("a credential in its command, arguments or URL");
    expect(blockedBy(server(playwright, { command: "TOKEN=•••• node", hasCredential: true }))).toContain("a credential in its command, arguments or URL");
    expect(blockedBy(server(sentry, { url: "https://mcp.sentry.dev/other" }))).toBeNull();
  });

  it("gives the reasons in the order the sync checks them", () => {
    const old = rows({ claude: "2.1.40" });
    const blockedBy = (installed: InstalledConnector) => {
      const [item] = computeDrift({ ...base, catalog, profile: withConnectors([installed.name]), agents: old, connectors: [account("", [installed])] });
      return item.kind === "connector" ? item.blocked : undefined;
    };
    const wsWithCredential = server(playwright, { transport: "ws", command: null, url: "wss://x?token=••••", hasCredential: true });
    expect(blockedBy(wsWithCredential)).toContain("a credential in its command, arguments or URL");
    expect(blockedBy({ ...wsWithCredential, headerKeys: ["Authorization"] })).toContain("env or header values");
  });

  it("replaces any entry with add-json, which puts it back as it was", () => {
    const connectors = [account("", [server(playwright, { transport: "ws", command: null, args: ["--token", "••••"], envKeys: ["K"], hasCredential: true })])];
    expect(
      computeDrift({ ...base, catalog, profile: withConnectors(["playwright"]), agents: claude, connectors }),
    ).toMatchObject([{ kind: "connector", state: "differs", blocked: null }]);
  });

  it("treats a Claude Code the same sync installs as Latest as new, so secrets can go on stdin", () => {
    const connectors = [account("", [])];
    const latest = profile([{ agentId: "claude", rule: { kind: "latest" } }], ["github"]);
    expect(computeDrift({ ...base, catalog, profile: latest, agents: rows({}), connectors })).toMatchObject([
      { kind: "missing", agentId: "claude" },
      { kind: "connector", claudeVersion: null, blocked: null },
    ]);
  });
});

describe("an agent the app no longer knows", () => {
  it("is named by its id", () => {
    const ghost = "ghost" as AgentId;
    expect(driftRowText({ kind: "missing", agentId: ghost, rule: { kind: "latest" }, manual: false }).title).toBe("ghost");
    expect(driftRowText({ kind: "version", agentId: ghost, rule: { kind: "latest" }, installed: "1", manual: false }).title).toBe("ghost");
    expect(driftRowText({ kind: "extra", agentId: ghost, version: null }).title).toBe("ghost");
  });
});

describe("connector steps", () => {
  const missing: DriftItem = {
    kind: "connector",
    state: "missing",
    connector: playwright,
    accounts: [{ configDir: "", replace: false }, { configDir: "/w", replace: false }],
    fields: [],
    claudeVersion: "2.1.400",
    blocked: null,
  };
  const differs: DriftItem = {
    kind: "connector",
    state: "differs",
    connector: github,
    accounts: [{ configDir: "", replace: true }],
    fields: ["arguments"],
    claudeVersion: "2.1.400",
    blocked: null,
  };
  const signIn: DriftItem = { kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] };

  it("runs agents, then connectors, then settings; sign-in is never a step", () => {
    const steps = driftSteps(
      [{ kind: "auto-updater", disable: true, configDirs: [""] }, missing, signIn, differs, { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false }],
      "posix",
    );
    expect(steps.map((s) => s.id)).toEqual(["agent:claude", "connector:playwright", "connector:github", "auto-updater"]);
    expect(steps[1]).toEqual({
      id: "connector:playwright",
      kind: "connector",
      connector: playwright,
      accounts: missing.kind === "connector" ? missing.accounts : [],
      claudeVersion: "2.1.400",
      title: "Add connector playwright in 2 accounts",
      command: "claude mcp add-json playwright - --scope user",
    });
    expect(steps[2]).toMatchObject({
      title: "Update connector github",
      command: "claude mcp remove github --scope user, then claude mcp add-json github - --scope user",
    });
  });

  it("sends the definition and accounts, never a command line", () => {
    const [step] = driftSteps([missing], "posix");
    expect(step.kind === "connector" && connectorStepRequest(step)).toEqual({
      connector: playwright,
      accounts: [{ configDir: "", replace: false }, { configDir: "/w", replace: false }],
      claudeVersion: "2.1.400",
    });
  });

  it("describes connector rows", () => {
    expect(driftRowText(missing)).toEqual({
      section: "Connector",
      title: "playwright",
      detail: "Missing · stdio · npx @playwright/mcp@latest",
      status: "Missing",
    });
    expect(driftRowText(differs)).toEqual({
      section: "Connector",
      title: "github",
      detail: "Differs in arguments · stdio",
      status: "Differs",
    });
    expect(driftRowText(signIn)).toEqual({
      section: "Connector",
      title: "sentry",
      detail: "Registered, not signed in · http OAuth",
      status: "Needs sign-in",
    });
    expect(
      driftRowText({ kind: "connector-extra", installed: server(github), configDirs: [""], inCatalog: true }),
    ).toEqual({ section: "Connector", title: "github", detail: "Installed · not in profile", status: "Not in profile" });
    expect(driftRowText({ ...missing, blocked: "Install Claude Code on this machine first" })).toMatchObject({
      detail: "Missing · stdio · npx @playwright/mcp@latest · Install Claude Code on this machine first",
      status: "Can't sync",
    });
  });
});

describe("reviewNote", () => {
  it("explains each item the review lists but cannot tick", () => {
    expect(reviewNote({ kind: "missing", agentId: "pi", rule: { kind: "latest" }, manual: true }, "forge")).toMatchObject({
      key: "agent:pi",
      title: "Pi Coding Agent needs a manual install",
    });
    expect(reviewNote({ kind: "connector-sign-in", name: "sentry", transport: "http", configDirs: [""] }, "forge")).toEqual({
      key: "sign-in:sentry",
      title: "sentry needs sign-in",
      detail: "Atelier cannot sign in for you. After the sync, open Claude Code on forge and run /mcp.",
    });
    const blocked: DriftItem = {
      kind: "connector",
      state: "missing",
      connector: github,
      accounts: [],
      fields: [],
      claudeVersion: "2.1.40",
      blocked: "Update Claude Code first",
    };
    expect(reviewNote(blocked, "forge")).toEqual({
      key: "connector:github",
      title: "github can't be added yet",
      detail: "Update Claude Code first",
    });
    expect(reviewNote({ kind: "extra", agentId: "codex", version: null }, "forge")).toBeNull();
  });
});

describe("stepDetail", () => {
  it("shows the command, and where a connector's secrets come from", () => {
    const [agent, withSecret, plain] = driftSteps(
      [
        { kind: "missing", agentId: "claude", rule: { kind: "latest" }, manual: false },
        {
          kind: "connector",
          state: "missing",
          connector: github,
          accounts: [{ configDir: "", replace: false }],
          fields: [],
          claudeVersion: null,
          blocked: null,
        },
        {
          kind: "connector",
          state: "missing",
          connector: playwright,
          accounts: [{ configDir: "", replace: false }],
          fields: [],
          claudeVersion: null,
          blocked: null,
        },
      ],
      "posix",
    );
    expect(stepDetail(agent)).toBe("curl -fsSL https://claude.ai/install.sh | bash");
    expect(stepDetail(withSecret)).toBe(
      "claude mcp add-json github - --scope user · GITHUB_TOKEN from the keychain, on stdin",
    );
    expect(stepDetail(plain)).toBe("claude mcp add-json playwright - --scope user");
  });
});
