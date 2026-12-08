import { describe, it, expect } from "vitest";
import leaks from "../../../../packages/shared/src/fixtures/connectorLeaks.json";
import masking from "../../../../packages/shared/src/fixtures/connectorMasking.json";
import {
  connectorDiffers,
  connectorDraftError,
  connectorFromInstalled,
  connectorImportError,
  connectorInstallPlan,
  connectorTarget,
  emptyConnector,
  hasMaskedCredential,
  maskArgs,
  maskCommand,
  maskUrl,
  normalizeConnectors,
  sameTarget,
  secretChanges,
  secretNames,
  secretRowsError,
  supportsAddJson,
  type ConnectorDefinition,
  type InstalledConnector,
} from "./connectors";

const github: ConnectorDefinition = {
  name: "github",
  transport: "stdio",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-github"],
  url: "",
  envVars: ["GITHUB_TOKEN"],
  headers: [],
  auth: "secret",
};

const playwright: ConnectorDefinition = {
  ...emptyConnector(),
  name: "playwright",
  command: "npx",
  args: ["@playwright/mcp@latest"],
};

const sentry: ConnectorDefinition = {
  ...emptyConnector(),
  name: "sentry",
  transport: "http",
  url: "https://mcp.sentry.dev/mcp",
  auth: "oauth",
};

function installed(def: ConnectorDefinition, patch: Partial<InstalledConnector> = {}): InstalledConnector {
  return {
    name: def.name,
    transport: def.transport,
    command: def.transport === "stdio" ? def.command : null,
    args: def.transport === "stdio" ? def.args : [],
    url: def.transport === "stdio" ? null : def.url,
    envKeys: def.envVars,
    headerKeys: def.headers,
    signedIn: null,
    ...patch,
  };
}

describe("normalizeConnectors", () => {
  it("keeps valid entries and defaults missing lists", () => {
    expect(normalizeConnectors([{ name: "playwright", transport: "stdio", command: "npx", auth: "none" }])).toEqual([
      { name: "playwright", transport: "stdio", command: "npx", args: [], url: "", envVars: [], headers: [], auth: "none" },
    ]);
  });

  it("drops entries without a valid name, transport or auth", () => {
    expect(
      normalizeConnectors([
        null,
        { name: "bad name", transport: "stdio", auth: "none" },
        { name: "x", transport: "ws", auth: "none" },
        { name: "y", transport: "http", auth: "magic" },
        "github",
      ]),
    ).toEqual([]);
    expect(normalizeConnectors("nope")).toEqual([]);
  });

  it("drops non-string list items", () => {
    expect(normalizeConnectors([{ ...github, args: ["-y", 3], envVars: ["A", null] }])[0]).toMatchObject({
      args: ["-y"],
      envVars: ["A"],
    });
  });
});

describe("connectorDraftError", () => {
  it("accepts complete definitions", () => {
    expect(connectorDraftError(github, [], false)).toBeNull();
    expect(connectorDraftError(sentry, [], false)).toBeNull();
    expect(connectorDraftError(playwright, [], false)).toBeNull();
  });

  it("needs a name Claude Code accepts, unique in the catalog when new", () => {
    expect(connectorDraftError({ ...github, name: "" }, [], false)).toBe("Give the connector a name");
    expect(connectorDraftError({ ...github, name: "my github" }, [], false)).toMatch(/letters, digits/);
    expect(connectorDraftError(github, [github], false)).toBe("The catalog already has a connector called github");
    expect(connectorDraftError(github, [github], true)).toBeNull();
  });

  it("needs a command for stdio and an http(s) URL otherwise", () => {
    expect(connectorDraftError({ ...playwright, command: " " }, [], false)).toBe("Enter the command that starts the server");
    expect(connectorDraftError({ ...sentry, url: "" }, [], false)).toBe("Enter the server URL");
    expect(connectorDraftError({ ...sentry, url: "ftp://x" }, [], false)).toBe("The URL must start with https:// or http://");
    expect(connectorDraftError({ ...sentry, url: "https://" }, [], false)).toBe("The URL must start with https:// or http://");
  });

  it("refuses line breaks in the command or arguments", () => {
    expect(connectorDraftError({ ...playwright, command: "npx\nrm" }, [], false)).toMatch(/line break/);
    expect(connectorDraftError({ ...playwright, args: ["a\nb"] }, [], false)).toMatch(/line break/);
  });

  it("matches secrets with the auth kind", () => {
    expect(connectorDraftError({ ...github, envVars: [] }, [], false)).toBe(
      "Add the environment variables the server reads its secrets from",
    );
    expect(connectorDraftError({ ...sentry, auth: "secret" }, [], false)).toBe("Add the headers that carry the secrets");
    expect(connectorDraftError({ ...playwright, envVars: ["TOKEN"] }, [], false)).toBe(
      "Set auth to Secrets: Atelier keeps every variable value in the keychain",
    );
    expect(connectorDraftError({ ...playwright, auth: "oauth" }, [], false)).toBe("OAuth needs an http or sse server");
  });

  it("checks secret names", () => {
    expect(connectorDraftError({ ...github, envVars: ["1BAD"] }, [], false)).toBe("1BAD is not a valid variable name");
    expect(connectorDraftError({ ...github, envVars: ["A", "A"] }, [], false)).toBe("A is listed twice");
    expect(
      connectorDraftError({ ...sentry, auth: "secret", headers: ["Bad Header"] }, [], false),
    ).toBe("Bad Header is not a valid header name");
  });
});

describe("secretNames and connectorTarget", () => {
  it("reads env vars for stdio and headers for remote servers", () => {
    expect(secretNames(github)).toEqual(["GITHUB_TOKEN"]);
    expect(secretNames({ ...sentry, headers: ["Authorization"], auth: "secret" })).toEqual(["Authorization"]);
  });

  it("shows the command line or the URL", () => {
    expect(connectorTarget(github)).toBe("npx -y @modelcontextprotocol/server-github");
    expect(connectorTarget(sentry)).toBe("https://mcp.sentry.dev/mcp");
  });
});

describe("supportsAddJson", () => {
  it("compares with 2.1.327 numerically", () => {
    expect(supportsAddJson("2.1.327")).toBe(true);
    expect(supportsAddJson("2.1.400")).toBe(true);
    expect(supportsAddJson("2.2.0")).toBe(true);
    expect(supportsAddJson("3.0")).toBe(true);
    expect(supportsAddJson("2.1.40")).toBe(false);
    expect(supportsAddJson("1.9.999")).toBe(false);
  });

  it("assumes a current Claude Code when the version is unknown", () => {
    expect(supportsAddJson(null)).toBe(true);
    expect(supportsAddJson("garbage")).toBe(true);
  });
});

describe("connectorInstallPlan", () => {
  it("uses add-json with the JSON on stdin on a current Claude Code", () => {
    expect(connectorInstallPlan(github, "2.1.400")).toEqual({
      kind: "add-json",
      command: "claude mcp add-json github - --scope user",
    });
  });

  it("falls back to claude mcp add when nothing secret is involved", () => {
    expect(connectorInstallPlan(playwright, "2.1.40")).toEqual({
      kind: "legacy",
      command: "claude mcp add --scope user playwright -- npx @playwright/mcp@latest",
    });
    expect(connectorInstallPlan(sentry, "2.1.40")).toEqual({
      kind: "legacy",
      command: "claude mcp add --scope user --transport http sentry https://mcp.sentry.dev/mcp",
    });
  });

  it("quotes arguments in the shown fallback command", () => {
    const spaced = { ...playwright, args: ["--title", "my browser", "it's"] };
    expect(connectorInstallPlan(spaced, "2.1.40")).toMatchObject({
      command: "claude mcp add --scope user playwright -- npx --title 'my browser' 'it'\\''s'",
    });
  });

  it("refuses the fallback when a secret would land on the command line", () => {
    expect(connectorInstallPlan(github, "2.1.40")).toEqual({
      kind: "blocked",
      reason: "Claude Code 2.1.40 is older than 2.1.327, which can take secrets without putting them on the command line. Update Claude Code, then sync again.",
    });
  });
});

describe("connectorDiffers", () => {
  it("is empty when the installed entry matches", () => {
    expect(connectorDiffers(github, installed(github))).toEqual([]);
    expect(connectorDiffers(sentry, installed(sentry))).toEqual([]);
  });

  it("names each field that differs", () => {
    expect(connectorDiffers(github, installed(github, { args: ["-y", "other"] }))).toEqual(["arguments"]);
    expect(connectorDiffers(github, installed(github, { command: "bunx", envKeys: [] }))).toEqual([
      "command",
      "secrets",
    ]);
    expect(connectorDiffers(sentry, installed(sentry, { url: "https://x.dev/mcp" }))).toEqual(["URL"]);
    const withToken = { ...github, command: "GITHUB_TOKEN=abc npx" };
    expect(connectorDiffers(withToken, installed(withToken, { command: "GITHUB_TOKEN=•••• npx" }))).toEqual([]);
    expect(connectorDiffers(withToken, installed(withToken, { command: "OTHER=•••• npx" }))).toEqual(["command"]);
    expect(connectorDiffers(sentry, installed(sentry, { transport: "sse" }))).toEqual(["transport"]);
  });

  it("ignores the order of secret names", () => {
    const two = { ...github, envVars: ["A", "B"] };
    expect(connectorDiffers(two, installed(two, { envKeys: ["B", "A"] }))).toEqual([]);
  });

  it("compares the masked definition with the masked installed entry", () => {
    const keyed = { ...playwright, args: ["db-mcp", "--api-key", "k-1"] };
    expect(connectorDiffers(keyed, installed(keyed, { args: ["db-mcp", "--api-key", "••••"] }))).toEqual([]);
    expect(connectorDiffers(keyed, installed(keyed, { args: ["db-mcp", "--api-key", "k-1"] }))).toEqual(["arguments"]);
    const tokened = { ...sentry, url: "https://mcp.dev/mcp?token=abc" };
    expect(connectorDiffers(tokened, installed(tokened, { url: "https://mcp.dev/mcp?token=••••" }))).toEqual([]);
    expect(connectorDiffers(tokened, installed(tokened, { url: "https://other.dev/mcp?token=••••" }))).toEqual(["URL"]);
  });
});

describe("masking", () => {
  it("agrees with the samples the Rust side checks", () => {
    for (const { in: input, out } of masking.args) {
      const def = { ...playwright, args: input };
      expect(connectorDiffers(def, installed(def, { args: out })), input.join(" ")).toEqual([]);
    }
    for (const { in: input, out } of masking.urls) {
      const def = { ...sentry, url: input };
      expect(connectorDiffers(def, installed(def, { url: out })), input).toEqual([]);
    }
    for (const { in: input, out } of masking.commands) {
      const def = { ...playwright, command: input };
      expect(connectorDiffers(def, installed(def, { command: out })), input).toEqual([]);
    }
  });
});

describe("the leak corpus the Rust side checks", () => {
  it("masks and finds the credential of every known leak spelling", () => {
    for (const row of leaks as { command?: string; args?: string[]; url?: string; secret: string }[]) {
      const found: string[] = [];
      const written: string[] = [];
      const shown = [
        maskCommand(row.command ?? "", found, written),
        ...maskArgs(row.args ?? [], found),
        maskUrl(row.url ?? "", found),
      ].join(" ");
      expect(shown, JSON.stringify(row)).not.toContain(row.secret);
      expect(
        [...found, ...written].some((value) => value.includes(row.secret)),
        JSON.stringify(row),
      ).toBe(true);
    }
  });
});

describe("sameTarget", () => {
  it("binds stdio to the command and the ordered arguments", () => {
    expect(sameTarget(github, { ...github, envVars: [] })).toBe(true);
    expect(sameTarget(github, { ...github, command: "bunx" })).toBe(false);
    expect(sameTarget(github, { ...github, args: [...github.args].reverse() })).toBe(false);
    expect(sameTarget(github, sentry)).toBe(false);
  });

  it("binds http and sse to the URL only", () => {
    expect(sameTarget(sentry, { ...sentry, transport: "sse" })).toBe(true);
    expect(sameTarget(sentry, { ...sentry, url: "https://evil.dev/mcp" })).toBe(false);
  });
});

describe("connectorImportError", () => {
  it("refuses a server whose arguments or URL were masked", () => {
    expect(connectorImportError(installed(github))).toBeNull();
    expect(connectorImportError(installed(sentry))).toBeNull();
    expect(connectorImportError(installed(playwright, { args: ["--token", "••••"] }))).toMatch(
      /^playwright has a credential in its command, arguments or URL/,
    );
    expect(connectorImportError(installed(sentry, { url: "https://••••@a.dev" }))).not.toBeNull();
  });
});

describe("hasMaskedCredential", () => {
  it("spots a mask in the command, the arguments or the URL only", () => {
    expect(hasMaskedCredential(installed(github))).toBe(false);
    expect(hasMaskedCredential(installed(github, { command: "GITHUB_TOKEN=•••• npx" }))).toBe(true);
    expect(hasMaskedCredential(installed(playwright, { args: ["-HAuthorization: ••••"] }))).toBe(true);
    expect(hasMaskedCredential(installed(sentry, { url: "https://a.dev/mcp?token=••••" }))).toBe(true);
    expect(hasMaskedCredential(installed(sentry, { url: null }))).toBe(false);
  });
});

describe("connectorFromInstalled", () => {
  it("turns a hand-installed server into a catalog entry, without values", () => {
    expect(connectorFromInstalled(installed(github))).toEqual(github);
    expect(connectorFromInstalled(installed(playwright))).toEqual(playwright);
  });

  it("marks a remote server Claude Code holds a sign-in for as OAuth", () => {
    expect(connectorFromInstalled(installed(sentry, { signedIn: true }))).toEqual(sentry);
    expect(connectorFromInstalled(installed(sentry, { signedIn: false })).auth).toBe("none");
    expect(connectorFromInstalled(installed(sentry, { signedIn: null })).auth).toBe("none");
  });

  it("reads an unknown transport as stdio when it has a command", () => {
    expect(connectorFromInstalled(installed(playwright, { transport: "ws" })).transport).toBe("stdio");
    expect(connectorFromInstalled(installed(sentry, { transport: "streamable-http" })).transport).toBe("http");
  });
});

describe("secretRowsError", () => {
  it("needs a value for each secret the keychain does not hold yet", () => {
    expect(secretRowsError([{ name: "A", value: "" }], { A: true })).toBeNull();
    expect(secretRowsError([{ name: "A", value: "x" }], {})).toBeNull();
    expect(secretRowsError([{ name: "A", value: "" }], {})).toBe("Enter a value for A");
    expect(secretRowsError([{ name: " ", value: "" }], {})).toBeNull();
  });
});

describe("secretChanges", () => {
  it("stores typed values and deletes names that were dropped", () => {
    expect(
      secretChanges(["A", "B"], [
        { name: "A", value: "" },
        { name: " C ", value: "new" },
      ]),
    ).toEqual({ values: { C: "new" }, removed: ["B"] });
  });
});
