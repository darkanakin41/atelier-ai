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

// The spaces trimmed or split on inside one argument, wider than the shell's
// separators so that --token<NBSP>tok still reads as a flag and its value. \s
// and Rust's char::is_whitespace disagree on U+0085 and U+FEFF; counting both
// keeps the trims the same as is_command_space in commands/connectors.rs.
const COMMAND_SPACE = /[\s\u0085]/;
const LEADING_SPACES = /^[\s\u0085]+/;
const TRAILING_SPACES = /[\s\u0085]+$/;

// A [start, end) range of a string.
type Span = [number, number];

// Schemes a URL parser reads with or without their slashes, and with \ for
// them after the scheme.
const SPECIAL_SCHEMES = ["http", "https", "ws", "wss", "ftp", "file"];

const SCHEME = /[A-Za-z][A-Za-z0-9+.-]*:/y;
const SCHEME_CHAR = /[A-Za-z0-9+.-]/;

// Where a URL that begins at from has its authority, after its scheme or
// nested schemes (jdbc:mysql://), and whether it has one; without one, where
// the rest starts (mailto:a?x=1).
function urlStart(value: string, from = 0): [number, boolean] | null {
  let pos = from;
  for (;;) {
    SCHEME.lastIndex = pos;
    const scheme = SCHEME.exec(value)?.[0];
    if (scheme === undefined) return pos > from ? [pos, false] : null;
    pos += scheme.length;
    if (SPECIAL_SCHEMES.includes(scheme.slice(0, -1).toLowerCase())) {
      while (value[pos] === "/" || value[pos] === "\\") pos++;
      return [pos, true];
    }
    if (value.startsWith("//", pos)) return [pos + 2, true];
  }
}

// Where each URL with an authority starts inside text, past its first
// character: a scheme after a character no scheme holds, as in
// `psql postgresql://u:p@h` or `x,https://u:p@h`. A scheme chain is read once,
// so the scan stays linear.
function innerUrlStarts(text: string): number[] {
  const starts: number[] = [];
  let afterSchemeChar = true;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const parsed = !afterSchemeChar && /[A-Za-z]/.test(c) ? urlStart(text, i) : null;
    if (parsed !== null) {
      if (parsed[1]) starts.push(i);
      i = parsed[0];
      afterSchemeChar = false;
      continue;
    }
    afterSchemeChar = SCHEME_CHAR.test(c);
    i++;
  }
  return starts;
}

// spans sorted, with those that overlap joined.
function merged(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Span[] = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && (start < last[1] || (start === last[0] && end === last[1]))) {
      last[1] = Math.max(last[1], end);
    } else {
      out.push([start, end]);
    }
  }
  return out;
}

// The URL secrets of an argument: of a URL that starts it, read to its end,
// and of each URL that starts inside it (innerUrlStarts), read up to the next
// space, quote or URL.
function textUrlSecrets(text: string): Span[] {
  const starts = innerUrlStarts(text);
  const secrets = urlSecrets(text);
  starts.forEach((start, k) => {
    const stop = k + 1 < starts.length ? starts[k + 1] : text.length;
    const found = text.slice(start, stop).search(/[\s\u0085'"`]/);
    const end = found === -1 ? stop : start + found;
    for (const span of shifted(urlSecrets(text.slice(start, end)), start)) secrets.push(span);
  });
  return merged(secrets);
}

// The value of each key=value pair of a query or fragment in [from, to).
function pairValues(value: string, from: number, to: number, secrets: Span[]): void {
  let pos = from;
  for (const pair of value.slice(from, to).split("&")) {
    const eq = pair.indexOf("=");
    if (eq !== -1 && eq + 1 < pair.length) secrets.push([pos + eq + 1, pos + pair.length]);
    pos += pair.length + 1;
  }
}

// Where the userinfo and every query or fragment value of a URL sit; anything
// else is kept as written, so the masked result compares equal with the one
// Rust returns. It takes the widest reading URL parsers give: a scheme may nest
// (jdbc:mysql://), a query or fragment counts without an authority too,
// Oracle's jdbc:oracle:thin:user/password@ has a userinfo, leading control
// characters and spaces are skipped, a tab or line break anywhere is dropped,
// a special scheme needs no slashes and takes \ for them, and the userinfo runs
// to the last @ before the first /, ? or #, a \ included. So \rhttps://u:p@h,
// ht\ttps://u:p@h, https:\\u:p@h and https://u:p\ss@h all mask. The ranges
// point at value as written.
function urlSecrets(value: string): Span[] {
  const lead = value.length - value.replace(/^[\x00-\x20]+/, "").length;
  let url = "";
  const at: number[] = [];
  for (let i = lead; i < value.length; i++) {
    if (value[i] === "\t" || value[i] === "\n" || value[i] === "\r") continue;
    at.push(i);
    url += value[i];
  }
  at.push(value.length);
  return parsedUrlSecrets(url).map(([start, end]) => (start === end ? [at[start], at[start]] : [at[start], at[end - 1] + 1]));
}

function parsedUrlSecrets(value: string): Span[] {
  const parsed = urlStart(value);
  if (parsed === null) return [];
  const [start, authority] = parsed;
  const thin = !authority && value.slice(0, start - 1).split(":").pop()?.toLowerCase() === "thin";
  const found = authority || thin ? value.slice(start).search(thin ? /[?#]/ : /[/?#]/) : 0;
  const end = found === -1 ? value.length : start + found;
  const secrets: Span[] = [];
  const at = value.slice(start, end).lastIndexOf("@");
  if (at !== -1) secrets.push([start, start + at]);
  const hashAt = value.indexOf("#", end);
  const hash = hashAt === -1 ? value.length : hashAt;
  const q = value.slice(end, hash).indexOf("?");
  if (q !== -1) pairValues(value, end + q + 1, hash, secrets);
  if (hash < value.length) pairValues(value, hash + 1, value.length, secrets);
  return secrets;
}

// `text` with each of `spans`, in order, replaced by the mask.
function masked(text: string, spans: Span[]): string {
  let out = "";
  let last = 0;
  for (const [start, end] of spans) {
    out += text.slice(last, start) + MASK;
    last = end;
  }
  return out + text.slice(last);
}

function shifted(spans: Span[], by: number): Span[] {
  return spans.map(([start, end]) => [start + by, end + by]);
}

// Each non-empty masked value is added to found, as in mask_url_into.
export function maskUrl(value: string, found: string[] = []): string {
  return maskedInto(value, urlSecrets(value), found);
}

function maskedInto(value: string, secrets: Span[], found: string[]): string {
  for (const [start, end] of secrets) if (start < end) found.push(value.slice(start, end));
  return masked(value, secrets);
}

function isHeaderFlag(arg: string): boolean {
  return arg === "--header" || arg === "-H";
}

function isHeader(text: string): boolean {
  const colon = text.indexOf(":");
  return colon !== -1 && HEADER_NAME_PATTERN.test(text.slice(0, colon).replace(TRAILING_SPACES, ""));
}

// The header of `-HName: value`, curl's attached short form.
function attachedHeader(arg: string): string | null {
  return arg.startsWith("-H") && isHeader(arg.slice(2)) ? arg.slice(2) : null;
}

// The value of `Name: value`, past the first colon and the spaces after it.
function headerValue(header: string): Span[] {
  const colon = header.indexOf(":");
  if (colon === -1) return [];
  const value = header.slice(colon + 1).replace(LEADING_SPACES, "");
  return value ? [[header.length - value.length, header.length]] : [];
}

// The value of `Name: value` when the name is credential-like. Spaces before
// the colon are allowed.
function headerSecret(header: string): Span[] {
  return isHeader(header) && isCredentialName(header.slice(0, header.indexOf(":"))) ? headerValue(header) : [];
}

// A flag and its value written as one argument with a space between, as in
// `--token tok`: the flag, and where the value starts.
function spacedFlag(arg: string): [string, number] | null {
  const space = arg.search(COMMAND_SPACE);
  if (space === -1) return null;
  const flag = arg.slice(0, space);
  const value = arg.slice(space).replace(LEADING_SPACES, "");
  return flag.startsWith("-") && value ? [flag, arg.length - value.length] : null;
}

function argSecrets(arg: string): Span[] {
  const header = attachedHeader(arg);
  if (header !== null) return shifted(headerSecret(header), 2);
  const spaced = spacedFlag(arg);
  if (spaced !== null) {
    const [flag, at] = spaced;
    if (isHeaderFlag(flag)) return shifted(headerSecret(arg.slice(at)), at);
    if (!flag.includes("=") && isCredentialName(flag)) return [[at, arg.length]];
  }
  const eq = arg.indexOf("=");
  if (eq !== -1) {
    const name = arg.slice(0, eq);
    const value = arg.slice(eq + 1);
    if (/^[A-Za-z0-9_.-]+$/.test(name)) {
      if (isHeaderFlag(name)) return shifted(headerSecret(value), eq + 1);
      return shifted(isCredentialName(name) && value ? [[0, value.length]] : textUrlSecrets(value), eq + 1);
    }
  }
  return textUrlSecrets(arg);
}

// Where a credential sits in each of a server's arguments: the value of a
// credential-named --flag=value, --flag value (in one argument or two) or
// NAME=value, of a credential-named header after --header or -H or attached
// as -HName: value, and the userinfo and query values of a URL. Each argument
// comes with whether it is a flag, which ends a --flag value before its value.
function argsSecrets(args: [string, boolean][]): Span[][] {
  let maskNext = false;
  let headerNext = false;
  return args.map(([arg, flag]) => {
    const [secret, header] = [maskNext, headerNext];
    maskNext = headerNext = false;
    if (!flag && secret) return [[0, arg.length]];
    if (!flag && header) return headerSecret(arg);
    const name = arg.split(COMMAND_SPACE)[0];
    maskNext = name.startsWith("-") && !name.includes("=") && attachedHeader(arg) === null && isCredentialName(name);
    headerNext = isHeaderFlag(arg);
    return argSecrets(arg);
  });
}

export function maskArgs(args: string[], found: string[] = []): string[] {
  return argsSecrets(args.map((arg) => [arg, arg.startsWith("-")])).map((secrets, i) => maskedInto(args[i], secrets, found));
}

// A character of a command argument: where it starts in the argument's value,
// the text it was written as in the command (several characters for an
// escape), and the quoted or unquoted run it was written in.
type CommandChar = { at: number; source: Span; run: number };
// flag: the argument starts with a - that no quote or backslash protects.
type CommandArg = { value: string; chars: CommandChar[]; flag: boolean };

type Quote = "'" | '"' | "$'";

const ANSI_C_ESCAPES = new Map([
  ["\\", "\\"],
  ["'", "'"],
  ['"', '"'],
  ["n", "\n"],
  ["t", "\t"],
  ["r", "\r"],
  ["a", "\x07"],
  ["b", "\b"],
  ["e", "\x1b"],
  ["E", "\x1b"],
  ["f", "\f"],
  ["v", "\v"],
  ["?", "?"],
]);

// The character an escape inside $'...' stands for, and how many characters
// it takes after the backslash. Unknown escapes stay as written, and a code
// point no Rust char can hold reads as U+FFFD. As bash pairs each backslash
// with the next character before decoding, \c before a quote or a lone
// backslash stays as written, so the quote still closes, and \c\\ is one
// escape.
function ansiCEscape(after: string[]): [string, number] | null {
  const first = after[0];
  if (first === undefined) return null;
  const simple = ANSI_C_ESCAPES.get(first);
  if (simple !== undefined) return [simple, 1];
  if (first === "c") {
    const control = after[1];
    if (control === "\\" && after[2] === "\\") return ["\x1c", 3];
    if (control === undefined || control === "'" || control === "\\" || control.charCodeAt(0) >= 0x80) return null;
    return [String.fromCharCode(control === "?" ? 0x7f : control.toUpperCase().charCodeAt(0) & 0x1f), 2];
  }
  const hex = first === "x" || first === "u" || first === "U";
  if (!hex && !/[0-7]/.test(first)) return null;
  const digit = hex ? /[0-9a-fA-F]/ : /[0-7]/;
  const max = first === "x" ? 2 : first === "u" ? 4 : first === "U" ? 8 : 3;
  const skip = hex ? 1 : 0;
  let digits = "";
  for (const c of after.slice(skip)) {
    if (digits.length === max || !digit.test(c)) break;
    digits += c;
  }
  if (!digits) return null;
  const code = parseInt(digits, hex ? 16 : 8);
  const char = (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff ? "\ufffd" : String.fromCodePoint(code);
  return [char, skip + digits.length];
}

// Splits a command into arguments as a shell does, without expanding $: a
// space, tab or newline outside quotes separates arguments (other Unicode
// spaces, as for bash, stay inside one), '...' is literal, "..." and $"..."
// take the escapes \", \\, \$ and \`, $'...' takes bash's escapes (\n, \t, \e,
// \cX, \xHH, \uHHHH, \UHHHHHHHH, octal \NNN and the others of ansiCEscape), a
// backslash outside quotes escapes the next character, a backslash before a
// line break (outside quotes or in "...") joins the lines, and parts written
// side by side make one argument. An unterminated quote runs to the end of
// the command.
function splitCommand(command: string): CommandArg[] {
  const positions: number[] = [];
  const chars: string[] = [];
  let pos = 0;
  for (const c of command) {
    positions.push(pos);
    chars.push(c);
    pos += c.length;
  }
  const args: CommandArg[] = [];
  let arg: CommandArg | null = null;
  let quote: Quote | null = null;
  let run = 0;
  let k = 0;
  while (k < chars.length) {
    const c = chars[k];
    const next: string | undefined = chars[k + 1];
    const lineBreak = next === "\n" ? 2 : next === "\r" && chars[k + 2] === "\n" ? 3 : 0;
    if (c === "\\" && (quote === null || quote === '"') && lineBreak > 0) {
      k += lineBreak;
      continue;
    }
    const opens: [Quote, number] | null =
      quote !== null
        ? null
        : c === "'" || c === '"'
          ? [c, 1]
          : c === "$" && next === "'"
            ? ["$'", 2]
            : c === "$" && next === '"'
              ? ['"', 2]
              : null;
    if (opens !== null) {
      quote = opens[0];
      run++;
      arg ??= { value: "", chars: [], flag: false };
      k += opens[1];
      continue;
    }
    if ((quote === '"' && c === '"') || ((quote === "'" || quote === "$'") && c === "'")) {
      quote = null;
      run++;
      k++;
      continue;
    }
    if (quote === null && (c === " " || c === "\t" || c === "\n")) {
      if (arg !== null) args.push(arg);
      arg = null;
      k++;
      continue;
    }
    let escaped: [string, number] | null = null;
    if (c === "\\" && next !== undefined && quote === null) escaped = [next, 1];
    if (c === "\\" && next !== undefined && quote === '"' && ['"', "\\", "$", "`"].includes(next)) escaped = [next, 1];
    if (c === "\\" && quote === "$'") escaped = ansiCEscape(chars.slice(k + 1, k + 10));
    const [value, len] = escaped === null ? [c, 1] : [escaped[0], 1 + escaped[1]];
    const end = k + len < chars.length ? positions[k + len] : command.length;
    arg ??= { value: "", chars: [], flag: false };
    if (arg.chars.length === 0) arg.flag = value === "-" && quote === null && len === 1;
    arg.chars.push({ at: arg.value.length, source: [positions[k], end], run });
    arg.value += value;
    k += len;
  }
  if (arg !== null) args.push(arg);
  return args;
}

// --header, -H, or short flags ending in H, such as -sH.
function isCommandHeaderFlag(arg: string): boolean {
  return arg === "--header" || /^-[A-Za-z]*H$/.test(arg);
}

// The header attached to --header=, -H= or -H, or written after a header flag
// and a space in the same argument, and where it starts. Failing closed,
// anything attached to -H counts.
function attachedCommandHeader(arg: string): [number, string] | null {
  const eq = arg.indexOf("=");
  if (eq !== -1 && isHeaderFlag(arg.slice(0, eq))) return [eq + 1, arg.slice(eq + 1)];
  const spaced = spacedFlag(arg);
  if (spaced !== null && isCommandHeaderFlag(spaced[0])) return [spaced[1], arg.slice(spaced[1])];
  return arg.startsWith("-H") && arg.length > 2 ? [2, arg.slice(2)] : null;
}

// A command header's value whatever its name: past the first colon, or,
// failing closed, the whole header when no header name comes before a colon
// (API_KEY=abc:def).
function commandHeaderSecret(header: string): Span[] {
  if (isHeader(header)) return headerValue(header);
  return header.replace(LEADING_SPACES, "") ? [[0, header.length]] : [];
}

// argsSecrets, plus a header rule that fails closed: a header given to
// --header, -H or -sH in the next argument or in the same one is masked
// whatever its name, and an unquoted space may have split its value
// (`--header Authorization: Bearer tok`), so every argument after it is
// masked whole up to the next flag (CommandArg.flag). Failing closed, a
// header flag starts the run even when it was masked whole as a credential's
// value (--no-token "-H" "Authorization: tok"), and then keeps its whole mask.
function commandSecrets(args: CommandArg[]): Span[][] {
  const secrets = argsSecrets(args.map((arg) => [arg.value, arg.flag]));
  let headerNext = false;
  let inHeader = false;
  args.forEach((arg, n) => {
    const whole = secrets[n].length === 1 && secrets[n][0][0] === 0 && secrets[n][0][1] === arg.value.length;
    if (!arg.flag && headerNext) {
      headerNext = false;
      inHeader = true;
      secrets[n] = commandHeaderSecret(arg.value);
    } else if (!arg.flag && inHeader) {
      secrets[n] = [[0, arg.value.length]];
    } else {
      headerNext = isCommandHeaderFlag(arg.value);
      const attached = attachedCommandHeader(arg.value);
      inHeader = attached !== null;
      if (attached !== null && !whole) secrets[n] = shifted(commandHeaderSecret(attached[1]), attached[0]);
    }
  });
  return secrets;
}

// The command is kept as written, quotes, escapes and whitespace included; a
// masked value is replaced by the mask once per quoted or unquoted run it was
// written in, so "a"b masks as "••••"••••, and an empty one (the userinfo of
// https://@h) gets the mask where it stands, as in maskArgs. Each non-empty
// masked value is added to found as the server would receive it, and to
// written as the command spells it when that differs. mask_command_into in
// commands/connectors.rs does the same.
export function maskCommand(command: string, found: string[] = [], written: string[] = []): string {
  const args = splitCommand(command);
  const spans: Span[] = [];
  commandSecrets(args).forEach((secrets, n) => {
    const { chars, value } = args[n];
    let k = 0;
    for (const [start, end] of secrets) {
      while (k < chars.length && chars[k].at < start) k++;
      if (start === end) {
        const at = k < chars.length ? chars[k].source[0] : chars.length > 0 ? chars[chars.length - 1].source[1] : null;
        if (at !== null) spans.push([at, at]);
        continue;
      }
      found.push(value.slice(start, end));
      const sourceStart = chars[k].source[0];
      let run: number | null = null;
      for (; k < chars.length && chars[k].at < end; k++) {
        if (run === chars[k].run) spans[spans.length - 1][1] = chars[k].source[1];
        else spans.push([...chars[k].source]);
        run = chars[k].run;
      }
      const source = command.slice(sourceStart, chars[k - 1].source[1]);
      if (source !== value.slice(start, end)) written.push(source);
    }
  });
  return masked(command, spans);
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
