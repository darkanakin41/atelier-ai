// MCP connectors at Claude Code user scope. commands/connectors.rs validates
// the same rules and builds the same commands, so what the sync review shows
// is what runs.

import { HEADER_NAME_PATTERN, maskArgs, maskCommand, maskUrl } from "@/lib/connectorMasking";

export type ConnectorTransport = "stdio" | "http" | "sse";

export type ConnectorAuth = "none" | "secret" | "oauth";

// A catalog entry. Env vars (stdio) and headers (http, sse) are names only:
// their values are secrets and live in the OS keychain.
export type ConnectorDefinition = {
  name: string;
  transport: ConnectorTransport;
  command: string;
  args: string[];
  url: string;
  envVars: string[];
  headers: string[];
  auth: ConnectorAuth;
};

export type ProfileConnector = { name: string };

// One user-scope server as an account's .claude.json declares it, without
// the env and header values, and with credentials in its command, args and
// URL masked by maskCommand / maskArgs / maskUrl. `transport` is the raw
// `type`, which may be one Atelier doesn't manage (ws, streamable-http).
// `signedIn` is null when the account's sign-ins can't be read (macOS keeps
// them in the Keychain).
// `hasCredential`: a non-empty credential was masked in the command, args or
// URL; the empty userinfo of https://@h shows a mask but holds none.
export type InstalledConnector = {
  name: string;
  transport: string;
  command: string | null;
  args: string[];
  url: string | null;
  envKeys: string[];
  headerKeys: string[];
  signedIn: boolean | null;
  hasCredential: boolean;
};

// configDir "" = the default ~/.claude account.
export type AccountConnectors = { configDir: string; servers: InstalledConnector[]; error: string | null };

type ConnectorInstallPlan =
  | { kind: "add-json"; command: string }
  | { kind: "legacy"; command: string }
  | { kind: "blocked"; reason: string };

const ADD_JSON_MIN_VERSION = "2.1.327";

const NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TRANSPORTS: ConnectorTransport[] = ["stdio", "http", "sse"];
const AUTHS: ConnectorAuth[] = ["none", "secret", "oauth"];

export const TRANSPORT_LABELS: Record<ConnectorTransport, string> = { stdio: "stdio", http: "http", sse: "sse" };

export const AUTH_LABELS: Record<ConnectorAuth, string> = { none: "None", secret: "Secrets", oauth: "OAuth" };

export function emptyConnector(): ConnectorDefinition {
  return { name: "", transport: "stdio", command: "", args: [], url: "", envVars: [], headers: [], auth: "none" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeConnector(raw: unknown): ConnectorDefinition | null {
  if (!isRecord(raw) || typeof raw.name !== "string" || !NAME_PATTERN.test(raw.name)) return null;
  const transport = raw.transport as ConnectorTransport;
  const auth = raw.auth as ConnectorAuth;
  if (!TRANSPORTS.includes(transport) || !AUTHS.includes(auth)) return null;
  return {
    name: raw.name,
    transport,
    command: text(raw.command),
    args: strings(raw.args),
    url: text(raw.url),
    envVars: strings(raw.envVars),
    headers: strings(raw.headers),
    auth,
  };
}

export function normalizeConnectors(raw: unknown): ConnectorDefinition[] {
  return Array.isArray(raw) ? raw.map(normalizeConnector).filter((c) => c !== null) : [];
}

export function secretNames(def: ConnectorDefinition): string[] {
  return def.transport === "stdio" ? def.envVars : def.headers;
}

function hasLineBreak(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.host !== "";
  } catch {
    return false;
  }
}

function secretsError(def: ConnectorDefinition): string | null {
  const names = secretNames(def);
  const stdio = def.transport === "stdio";
  if (def.auth === "secret" && names.length === 0) {
    return stdio ? "Add the environment variables the server reads its secrets from" : "Add the headers that carry the secrets";
  }
  if (def.auth !== "secret" && names.length > 0) {
    return "Set auth to Secrets: Atelier keeps every variable value in the keychain";
  }
  const pattern = stdio ? ENV_NAME_PATTERN : HEADER_NAME_PATTERN;
  const bad = names.find((n) => !pattern.test(n));
  if (bad !== undefined) return `${bad} is not a valid ${stdio ? "variable" : "header"} name`;
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  return twice === undefined ? null : `${twice} is listed twice`;
}

// `editing`: the draft replaces the catalog entry with its name.
export function connectorDraftError(def: ConnectorDefinition, catalog: ConnectorDefinition[], editing: boolean): string | null {
  const name = def.name.trim();
  if (!name) return "Give the connector a name";
  if (!NAME_PATTERN.test(name)) return "Use letters, digits, - and _ only, up to 64 characters";
  if (!editing && catalog.some((c) => c.name === name)) return `The catalog already has a connector called ${name}`;
  if (def.transport === "stdio") {
    if (!def.command.trim()) return "Enter the command that starts the server";
    if ([def.command, ...def.args].some(hasLineBreak)) return "The command and its arguments can't hold a line break";
  } else {
    if (!def.url.trim()) return "Enter the server URL";
    if (!isWebUrl(def.url.trim())) return "The URL must start with https:// or http://";
  }
  if (def.auth === "oauth" && def.transport === "stdio") return "OAuth needs an http or sse server";
  return secretsError(def);
}

// POSIX single quotes, for showing a command a person could paste.
function quoted(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

export function connectorTarget(def: ConnectorDefinition): string {
  return def.transport === "stdio" ? [def.command, ...def.args].map(quoted).join(" ") : def.url;
}

function versionParts(version: string): number[] | null {
  const release = version.split("-")[0];
  const parts = release.split(".").map(Number);
  return parts.length >= 2 && parts.every(Number.isInteger) ? parts : null;
}

// Unknown versions count as current: a fresh install from the same sync is.
export function supportsAddJson(version: string | null): boolean {
  const have = version === null ? null : versionParts(version);
  if (!have) return true;
  const need = versionParts(ADD_JSON_MIN_VERSION) ?? [];
  for (let i = 0; i < need.length; i++) {
    const diff = (have[i] ?? 0) - need[i];
    if (diff !== 0) return diff > 0;
  }
  return true;
}

export function connectorInstallPlan(def: ConnectorDefinition, claudeVersion: string | null): ConnectorInstallPlan {
  if (supportsAddJson(claudeVersion)) {
    return { kind: "add-json", command: `claude mcp add-json ${def.name} - --scope user` };
  }
  if (secretNames(def).length > 0) {
    return {
      kind: "blocked",
      reason: `Claude Code ${claudeVersion} is older than ${ADD_JSON_MIN_VERSION}, which can take secrets without putting them on the command line. Update Claude Code, then sync again.`,
    };
  }
  const command =
    def.transport === "stdio"
      ? `claude mcp add --scope user ${def.name} -- ${connectorTarget(def)}`
      : `claude mcp add --scope user --transport ${def.transport} ${def.name} ${def.url}`;
  return { kind: "legacy", command };
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// Secret values are not compared: Atelier never reads them back. The
// installed command, args and URL arrive masked, so a credential changed
// inside them is not seen.
export function connectorDiffers(def: ConnectorDefinition, found: InstalledConnector): string[] {
  if (found.transport !== def.transport) return ["transport"];
  const fields: string[] = [];
  if (def.transport === "stdio") {
    if (found.command !== maskCommand(def.command)) fields.push("command");
    if (!sameList(found.args, maskArgs(def.args))) fields.push("arguments");
    if (!sameSet(found.envKeys, def.envVars)) fields.push("secrets");
  } else {
    if (found.url !== maskUrl(def.url)) fields.push("URL");
    if (!sameSet(found.headerKeys, def.headers)) fields.push("secrets");
  }
  return fields;
}

// Whether two definitions send their secrets to the same server: the stored
// secrets are bound to it (target_fingerprint in commands/connectors.rs).
export function sameTarget(a: ConnectorDefinition, b: ConnectorDefinition): boolean {
  if (a.transport === "stdio" || b.transport === "stdio") {
    return a.transport === b.transport && a.command === b.command && sameList(a.args, b.args);
  }
  return a.url === b.url;
}

// A server whose command, args or URL held a credential arrives masked;
// importing it would store the mask as a real value.
export function connectorImportError(found: InstalledConnector): string | null {
  return found.hasCredential
    ? `${found.name} has a credential in its command, arguments or URL, which Atelier doesn't read. Add it to the catalog by hand in Profiles.`
    : null;
}

// Remote servers Claude Code holds a sign-in for are OAuth; one without a
// sign-in can't be told apart from a server that needs none.
export function connectorFromInstalled(found: InstalledConnector): ConnectorDefinition {
  const transport: ConnectorTransport =
    found.transport === "sse" ? "sse" : found.command !== null ? "stdio" : "http";
  if (transport === "stdio") {
    return {
      ...emptyConnector(),
      name: found.name,
      command: found.command ?? "",
      args: found.args,
      envVars: found.envKeys,
      auth: found.envKeys.length > 0 ? "secret" : "none",
    };
  }
  const auth: ConnectorAuth = found.headerKeys.length > 0 ? "secret" : found.signedIn === true ? "oauth" : "none";
  return { ...emptyConnector(), name: found.name, transport, url: found.url ?? "", headers: found.headerKeys, auth };
}

// One secret in the connector editor: its name, and a value typed to store.
export type SecretRow = { name: string; value: string };

// `stored`: name → whether the keychain already holds a value for it.
export function secretRowsError(rows: SecretRow[], stored: Record<string, boolean>): string | null {
  const missing = rows.find((r) => r.name.trim() && !r.value && !stored[r.name.trim()]);
  return missing ? `Enter a value for ${missing.name.trim()}` : null;
}

// What the keychain needs after a save: the values typed, and the names the
// connector no longer has. An empty value keeps the stored one.
export function secretChanges(
  previous: string[],
  rows: SecretRow[],
): { values: Record<string, string>; removed: string[] } {
  const names = rows.map((r) => r.name.trim()).filter(Boolean);
  const values = Object.fromEntries(rows.filter((r) => r.name.trim() && r.value).map((r) => [r.name.trim(), r.value]));
  return { values, removed: previous.filter((name) => !names.includes(name)) };
}
