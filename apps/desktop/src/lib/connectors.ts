// MCP connectors at Claude Code user scope. commands/connectors.rs validates
// the same rules and builds the same commands, so what the sync review shows
// is what runs.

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
// the env and header values, and with credentials in its args and URL masked
// by maskArgs / maskUrl. `transport` is the raw `type`, which may be one
// Atelier doesn't manage (ws, streamable-http). `signedIn` is null when the
// account's sign-ins can't be read (macOS keeps them in the Keychain).
export type InstalledConnector = {
  name: string;
  transport: string;
  command: string | null;
  args: string[];
  url: string | null;
  envKeys: string[];
  headerKeys: string[];
  signedIn: boolean | null;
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
const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/;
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

const MASK = "••••";

// The same rules as commands/connectors.rs, checked against
// packages/shared/src/fixtures/connectorMasking.json on both sides.
function isCredentialName(name: string): boolean {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    ["auth", "pwd", "pass"].includes(n) ||
    n.endsWith("key") ||
    ["token", "secret", "passw", "credential", "bearer", "authorization", "cookie"].some((w) => n.includes(w))
  );
}

// Masks the userinfo and every query value of a URL; anything else is kept as
// written, so the result compares equal with the one Rust returns.
function maskUrl(value: string): string {
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)) return value;
  const start = value.indexOf("://") + 3;
  const found = value.slice(start).search(/[/?#]/);
  const end = found === -1 ? value.length : start + found;
  let authority = value.slice(start, end);
  const at = authority.lastIndexOf("@");
  if (at !== -1) authority = MASK + authority.slice(at);
  let rest = value.slice(end);
  const q = rest.indexOf("?");
  const hash = rest.indexOf("#");
  if (q !== -1 && (hash === -1 || q < hash)) {
    const stop = hash === -1 ? rest.length : hash;
    const masked = rest
      .slice(q + 1, stop)
      .split("&")
      .map((p) => {
        const eq = p.indexOf("=");
        return eq !== -1 && eq + 1 < p.length ? p.slice(0, eq + 1) + MASK : p;
      })
      .join("&");
    rest = rest.slice(0, q + 1) + masked + rest.slice(stop);
  }
  return value.slice(0, start) + authority + rest;
}

function isHeaderFlag(arg: string): boolean {
  return arg === "--header" || arg === "-H";
}

function isHeader(text: string): boolean {
  const colon = text.indexOf(":");
  return colon !== -1 && HEADER_NAME_PATTERN.test(text.slice(0, colon).trimEnd());
}

// The header of `-HName: value`, curl's attached short form.
function attachedHeader(arg: string): string | null {
  return arg.startsWith("-H") && isHeader(arg.slice(2)) ? arg.slice(2) : null;
}

// `Name: value`, its value masked when the name is credential-like. Spaces
// before the colon are kept as written.
function maskHeader(header: string): string {
  if (!isHeader(header)) return header;
  const colon = header.indexOf(":");
  const name = header.slice(0, colon);
  const rest = header.slice(colon + 1);
  const value = rest.trimStart();
  if (!isCredentialName(name) || !value.trim()) return header;
  return `${name}:${rest.slice(0, rest.length - value.length)}${MASK}`;
}

function maskArg(arg: string): string {
  const header = attachedHeader(arg);
  if (header !== null) return `-H${maskHeader(header)}`;
  const eq = arg.indexOf("=");
  if (eq !== -1) {
    const name = arg.slice(0, eq);
    const value = arg.slice(eq + 1);
    if (/^[A-Za-z0-9_.-]+$/.test(name)) {
      if (isHeaderFlag(name)) return `${name}=${maskHeader(value)}`;
      return `${name}=${isCredentialName(name) && value ? MASK : maskUrl(value)}`;
    }
  }
  return maskUrl(arg);
}

// Masks what looks like a credential in a server's arguments: the value of a
// credential-named --flag=value, --flag value or NAME=value, of a
// credential-named header after --header or -H or attached as -HName: value,
// and the userinfo and query values of a URL.
function maskArgs(args: string[]): string[] {
  let maskNext = false;
  let headerNext = false;
  return args.map((arg) => {
    const [secret, header] = [maskNext, headerNext];
    maskNext = headerNext = false;
    if (!arg.startsWith("-") && secret) return MASK;
    if (!arg.startsWith("-") && header) return maskHeader(arg);
    maskNext = arg.startsWith("-") && !arg.includes("=") && attachedHeader(arg) === null && isCredentialName(arg);
    headerNext = isHeaderFlag(arg);
    return maskArg(arg);
  });
}

// \s and Rust's char::is_whitespace disagree on U+0085 and U+FEFF; counting
// both keeps the split the same as mask_command_into in commands/connectors.rs.
const COMMAND_SPACE = /([\s\u0085]+)/;

const QUOTES = /^['"]+|['"]+$/g;

// The header word of a command, whatever its name: the value after the first
// colon is masked, or the whole word when it has no colon. Quotes around the
// word stay as written.
function maskCommandHeader(header: string): string {
  const core = header.replace(QUOTES, "");
  const colon = core.indexOf(":");
  const secret = colon === -1 ? core : core.slice(colon + 1);
  if (!secret) return header;
  const trail = header.slice(header.replace(/['"]+$/, "").length);
  return `${header.slice(0, header.length - trail.length - secret.length)}${MASK}${trail}`;
}

// `--header=Name: value`, or -H with anything attached, its header masked.
// Failing closed, -H<rest> counts as a header whatever rest is:
// `-H" Authorization: Bearer tok"` splits into words whose first holds no
// header.
function maskAttachedCommandHeader(word: string): string | null {
  const eq = word.indexOf("=");
  if (eq !== -1 && isHeaderFlag(word.slice(0, eq))) {
    return `${word.slice(0, eq + 1)}${maskCommandHeader(word.slice(eq + 1))}`;
  }
  if (word.startsWith("-H") && word.length > 2) {
    return `-H${maskCommandHeader(word.slice(2))}`;
  }
  return null;
}

// The whitespace between words is kept as written. A header value may hold
// spaces, and the split can't tell where it ends, so the header's value is
// masked whatever its name, and so is every word after it up to the next word
// starting with -.
function maskCommand(command: string): string {
  const parts = command.split(COMMAND_SPACE).filter((p) => p !== "");
  const isWord = (part: string) => !COMMAND_SPACE.test(part[0]);
  const words = parts.filter(isWord);
  const masked = maskArgs(words);
  let headerNext = false;
  let inHeader = false;
  words.forEach((word, i) => {
    if (word.startsWith("-")) {
      headerNext = isHeaderFlag(word);
      const attached = maskAttachedCommandHeader(word);
      inHeader = attached !== null;
      if (attached !== null) masked[i] = attached;
    } else if (headerNext) {
      headerNext = false;
      inHeader = true;
      masked[i] = maskCommandHeader(word);
    } else if (inHeader) {
      masked[i] = MASK;
    }
  });
  let next = 0;
  return parts.map((p) => (isWord(p) ? masked[next++] : p)).join("");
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
export function hasMaskedCredential(found: InstalledConnector): boolean {
  return [found.command ?? "", ...found.args, found.url ?? ""].some((v) => v.includes(MASK));
}

export function connectorImportError(found: InstalledConnector): string | null {
  return hasMaskedCredential(found)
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
