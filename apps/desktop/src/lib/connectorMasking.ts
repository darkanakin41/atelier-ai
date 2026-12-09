// Masks the credentials an MCP server's command, arguments or URL may hold
// before they are shown or compared.

const MASK = "••••";

export const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/;


// The same rules as commands/connector_masking.rs, checked against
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
// keeps the trims the same as is_command_space in
// commands/connector_masking.rs.
const COMMAND_SPACE = /[\s\u0085]/;
const LEADING_SPACES = /^[\s\u0085]+/;
const TRAILING_SPACES = /[\s\u0085]+$/;
const NEXT_SPACE = new RegExp(COMMAND_SPACE.source, "g");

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

// Whether a scheme chain such as jdbc:oracle:thin: ends in Oracle's thin, whose
// user/password@ has no // before it.
function isThin(chain: string): boolean {
  return chain.replace(/:+$/, "").split(":").pop()?.toLowerCase() === "thin";
}

// Where each URL starts inside text, past its first character, and whether it
// has a userinfo that may hold a scheme-like u: (an authority, or Oracle's
// thin): a letter that no letter comes before, as digits, +, - and . start no
// scheme, as in `psql postgresql://u:p@h`, `x,https://u:p@h`,
// `-dpostgresql://u:p@h`, `${DB:-postgresql://u:p@h}` or `x mailto:a?token=t`.
// A scheme chain is read once, so the scan stays linear.
function innerUrlStarts(text: string): [number, boolean][] {
  const starts: [number, boolean][] = [];
  let inScheme = /^[A-Za-z]/.test(text);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const letter = /[A-Za-z]/.test(c);
    const parsed = !inScheme && letter ? urlStart(text, i) : null;
    if (parsed !== null) {
      starts.push([i, parsed[1] || isThin(text.slice(i, parsed[0]))]);
      i = parsed[0];
      inScheme = false;
      continue;
    }
    inScheme = letter || (inScheme && SCHEME_CHAR.test(c));
    i++;
  }
  return starts;
}

// spans sorted, with those that overlap joined, and an empty one that touches
// another folded into it, so each place gets one mask.
export function merged(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Span[] = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && (start < last[1] || (start === last[1] && (start === end || last[0] === last[1])))) {
      last[1] = Math.max(last[1], end);
    } else {
      out.push([start, end]);
    }
  }
  return out;
}

// The URL secrets of an argument: of a URL that starts it, read to its end,
// and of each URL that starts inside it (innerUrlStarts), read up to the next
// space and also, as one URL may sit in another's query
// (?next=https://x/&token=t), up to the next URL: for a URL with a userinfo,
// the next one with a userinfo, as its userinfo may read as a scheme (u: in
// https://u:p@h). Each space-free piece is also read whole once, so the scan
// stays linear. A quote that ends a masked value before a space or the end is
// kept, as it closes the quote the URL was written in (curl 'https://h/?a=1').
function textUrlSecrets(text: string): Span[] {
  const starts = innerUrlStarts(text);
  const stops: number[] = new Array(starts.length);
  let nextAuthority = text.length;
  for (let k = starts.length - 1; k >= 0; k--) {
    const [start, userinfo] = starts[k];
    stops[k] = userinfo ? nextAuthority : k + 1 < starts.length ? starts[k + 1][0] : text.length;
    if (userinfo) nextAuthority = start;
  }
  const inner: Span[] = [];
  let pieceEnd = 0;
  starts.forEach(([start], k) => {
    if (start >= pieceEnd) {
      NEXT_SPACE.lastIndex = start;
      pieceEnd = NEXT_SPACE.exec(text)?.index ?? text.length;
      for (const span of shifted(urlSecrets(text.slice(start, pieceEnd)), start)) inner.push(span);
    }
    for (const span of shifted(urlSecrets(text.slice(start, Math.min(stops[k], pieceEnd))), start)) inner.push(span);
  });
  const secrets = urlSecrets(text);
  for (const [start, end] of inner) {
    const kept = text.slice(start, end).replace(/['"`]+$/, "").length;
    const closes = end === text.length || COMMAND_SPACE.test(text[end]);
    secrets.push(kept > 0 && closes ? [start, start + kept] : [start, end]);
  }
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
// Oracle's jdbc:oracle:thin:user/password@ has a userinfo up to its last @,
// leading control characters and spaces are skipped, a tab or line break
// anywhere is dropped, a special scheme needs no slashes and takes \ for them,
// and the userinfo runs to the last @ before the first /, ? or #, including a
// \. So \rhttps://u:p@h, ht\ttps://u:p@h, https:\\u:p@h and
// https://u:p\ss@h all mask. The ranges point at value as written.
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

// A thin userinfo runs to the last @, yet its query is read from the first ?
// or # too, as an @ may sit in a query value (thin:u/p@h?mail=a@b&token=t).
function parsedUrlSecrets(value: string): Span[] {
  const parsed = urlStart(value);
  if (parsed === null) return [];
  const [start, authority] = parsed;
  const thin = !authority && isThin(value.slice(0, start));
  const stopAt = (pattern: RegExp): number => {
    const stop = value.slice(start).search(pattern);
    return stop === -1 ? value.length : start + stop;
  };
  let userinfoEnd = start;
  let queryFrom = start;
  if (authority) {
    userinfoEnd = queryFrom = stopAt(/[/?#]/);
  } else if (thin) {
    userinfoEnd = start + value.slice(start).lastIndexOf("@") + 1;
    queryFrom = stopAt(/[?#]/);
  }
  const secrets: Span[] = [];
  const at = value.slice(start, userinfoEnd).lastIndexOf("@");
  if (at !== -1) secrets.push([start, start + at]);
  const hashAt = value.indexOf("#", queryFrom);
  const hash = hashAt === -1 ? value.length : hashAt;
  const q = value.slice(queryFrom, hash).indexOf("?");
  if (q !== -1) pairValues(value, queryFrom + q + 1, hash, secrets);
  if (hash < value.length) pairValues(value, hash + 1, value.length, secrets);
  return merged(secrets);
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

// curl's short options that take no value. In a cluster such as -sH, only
// these may come before H: one that takes a value takes the rest of the
// cluster, so -XHEAD is -X HEAD.
const CURL_FLAGS_WITHOUT_VALUE = "0123456789:#BGIJLMNORSVZafgijklnpqsv";

// Where -H, or a cluster of short options that ends in H, ends.
function headerFlagEnd(arg: string): number | null {
  if (!arg.startsWith("-")) return null;
  let i = 1;
  while (i < arg.length && CURL_FLAGS_WITHOUT_VALUE.includes(arg[i])) i++;
  return arg[i] === "H" ? i + 1 : null;
}

// --header, -H, or short flags ending in H, such as -sH.
function isCommandHeaderFlag(arg: string): boolean {
  return arg === "--header" || headerFlagEnd(arg) === arg.length;
}

function isHeader(text: string): boolean {
  const colon = text.indexOf(":");
  return colon !== -1 && HEADER_NAME_PATTERN.test(text.slice(0, colon).replace(TRAILING_SPACES, ""));
}

// Where the text attached to -H, or to short flags ending in H, starts, as
// curl reads -sHName: value.
function attachedHeaderStart(arg: string): number | null {
  const at = headerFlagEnd(arg);
  return at !== null && at < arg.length ? at : null;
}

// The header of -HName: value or -sHName: value, curl's attached short form,
// and where it starts.
function attachedHeader(arg: string): [number, string] | null {
  const at = attachedHeaderStart(arg);
  return at !== null && isHeader(arg.slice(at)) ? [at, arg.slice(at)] : null;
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

// An argument header's value when its name is credential-like, or the whole
// header when no header name comes before a colon and it surely is a header:
// given to --header, to a flag with = (-H=tok), or holding a colon
// (-H " Authorization: tok"). -H is a host or a "follow links" flag to other
// tools (server -H localhost, ls -lH /tmp), which stays readable.
function argHeaderSecret(header: string, surely: boolean): Span[] {
  if (isHeader(header)) return headerSecret(header);
  return surely || header.includes(":") ? commandHeaderSecret(header) : [];
}

// A header's secret in an argument, with the URL secrets of the argument, as a
// header flag is a host flag to other tools (-H https://u:p@h).
function argHeaderSecrets(arg: string, header: Span[]): Span[] {
  return merged([...textUrlSecrets(arg), ...header]);
}

const ASSIGNMENT_NAME = /^[A-Za-z0-9_.-]+$/;

// The value of a credential-named NAME=value given to a header flag, as such a
// text is no header (-H token=tk).
function headerFlagAssignment(text: string): Span[] {
  const eq = text.indexOf("=");
  if (eq === -1 || eq + 1 === text.length) return [];
  const name = text.slice(0, eq);
  return ASSIGNMENT_NAME.test(name) && isCredentialName(name) ? [[eq + 1, text.length]] : [];
}

// A header flag's text: a header's secret, or else a credential-named
// NAME=value.
function headerFlagSecret(text: string, surely: boolean): Span[] {
  const secret = argHeaderSecret(text, surely);
  return secret.length > 0 ? secret : headerFlagAssignment(text);
}

// When the text attached to a header flag holds no secret (-Hfoo=1), the other
// rules read the argument.
function argSecrets(arg: string): Span[] {
  const header = attachedCommandHeader(arg);
  if (header !== null) {
    const surely = arg[header[0] - 1] === "=" || arg.split(COMMAND_SPACE)[0] === "--header";
    const secret = headerFlagSecret(header[1], surely);
    if (secret.length > 0) return argHeaderSecrets(arg, shifted(secret, header[0]));
  }
  const spaced = spacedFlag(arg);
  if (spaced !== null && !spaced[0].includes("=") && isCredentialName(spaced[0])) return [[spaced[1], arg.length]];
  const eq = arg.indexOf("=");
  if (eq !== -1) {
    const name = arg.slice(0, eq);
    const value = arg.slice(eq + 1);
    if (ASSIGNMENT_NAME.test(name)) {
      return shifted(isCredentialName(name) && value ? [[0, value.length]] : textUrlSecrets(value), eq + 1);
    }
  }
  return textUrlSecrets(arg);
}

// Where a credential sits in each of a server's arguments: the value of a
// credential-named --flag=value, --flag value (in one argument or two) or
// NAME=value, of a credential-named header after --header, -H or -sH or
// attached as -HName: value, the whole of a header with no header name there
// (argHeaderSecret), and the userinfo and query values of a URL. Each
// argument comes with whether it is a flag, which ends a --flag value before
// its value.
function argsSecrets(args: [string, boolean][]): Span[][] {
  let maskNext = false;
  // Whether the previous argument was a header flag, and if so --header.
  let headerNext: boolean | null = null;
  return args.map(([arg, flag]) => {
    const [secret, header] = [maskNext, headerNext];
    maskNext = false;
    headerNext = null;
    if (!flag && secret) return [[0, arg.length]];
    if (!flag && header !== null) return argHeaderSecrets(arg, headerFlagSecret(arg, header));
    const name = arg.split(COMMAND_SPACE)[0];
    maskNext = name.startsWith("-") && !name.includes("=") && attachedHeader(arg) === null && isCredentialName(name);
    headerNext = isCommandHeaderFlag(arg) ? arg === "--header" : null;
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

// The header attached to --header=, -H=, -H or -sH, or written after a header
// flag and a space in the same argument, and where it starts. Failing closed,
// anything attached to -H or -sH counts.
function attachedCommandHeader(arg: string): [number, string] | null {
  const eq = arg.indexOf("=");
  if (eq !== -1 && isCommandHeaderFlag(arg.slice(0, eq))) return [eq + 1, arg.slice(eq + 1)];
  const spaced = spacedFlag(arg);
  if (spaced !== null && isCommandHeaderFlag(spaced[0])) return [spaced[1], arg.slice(spaced[1])];
  const at = attachedHeaderStart(arg);
  return at === null ? null : [at, arg.slice(at)];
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
// commands/connector_masking.rs does the same.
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
