use std::ops::Range;

pub(super) const REDACTED: &str = "••••";

pub(super) fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// The same rules as `isCredentialName` in lib/connectorMasking.ts, checked
/// against packages/shared/src/fixtures/connectorMasking.json on both sides.
fn is_credential_name(name: &str) -> bool {
    let n: String = name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect();
    matches!(n.as_str(), "auth" | "pwd" | "pass")
        || n.ends_with("key")
        || ["token", "secret", "passw", "credential", "bearer", "authorization", "cookie"].iter().any(|w| n.contains(w))
}

/// Schemes a URL parser reads with or without their slashes, and with `\`
/// for `/` after the scheme.
const SPECIAL_SCHEMES: [&str; 6] = ["http", "https", "ws", "wss", "ftp", "file"];

/// Where a URL's authority starts, after its scheme or nested schemes
/// (`jdbc:mysql://`), and whether it has one; without one, where the rest
/// starts (`mailto:a?x=1`).
fn url_start(value: &str) -> Option<(usize, bool)> {
    let mut pos = 0;
    loop {
        let rest = &value[pos..];
        let len = rest.find(|c: char| !is_scheme_char(c)).unwrap_or(rest.len());
        let scheme = &rest[..len];
        if !scheme.starts_with(|c: char| c.is_ascii_alphabetic()) || !rest[len..].starts_with(':') {
            return (pos > 0).then_some((pos, false));
        }
        pos += len + 1;
        let after = &value[pos..];
        if SPECIAL_SCHEMES.iter().any(|special| scheme.eq_ignore_ascii_case(special)) {
            return Some((value.len() - after.trim_start_matches(['/', '\\']).len(), true));
        }
        if after.starts_with("//") {
            return Some((pos + 2, true));
        }
    }
}

fn is_scheme_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')
}

/// Whether a scheme chain such as `jdbc:oracle:thin:` ends in Oracle's
/// `thin`, whose `user/password@` has no `//` before it.
fn is_thin(chain: &str) -> bool {
    chain.trim_end_matches(':').rsplit(':').next().is_some_and(|scheme| scheme.eq_ignore_ascii_case("thin"))
}

/// Where each URL starts inside `text`, past its first character, and
/// whether it has a userinfo that may hold a scheme-like `u:` (an authority,
/// or Oracle's thin): a letter that no letter comes before, as digits, `+`,
/// `-` and `.` start no scheme, as in `psql postgresql://u:p@h`,
/// `x,https://u:p@h`, `-dpostgresql://u:p@h`, `${DB:-postgresql://u:p@h}`
/// or `x mailto:a?token=t`. A scheme chain is read once, so the scan stays
/// linear.
fn inner_url_starts(text: &str) -> Vec<(usize, bool)> {
    let mut starts = Vec::new();
    let (mut i, mut in_scheme) = (0, text.starts_with(|c: char| c.is_ascii_alphabetic()));
    while let Some(c) = text[i..].chars().next() {
        if !in_scheme && c.is_ascii_alphabetic() {
            if let Some((past, authority)) = url_start(&text[i..]) {
                starts.push((i, authority || is_thin(&text[i..i + past])));
                i += past;
                in_scheme = false;
                continue;
            }
        }
        in_scheme = c.is_ascii_alphabetic() || (in_scheme && is_scheme_char(c));
        i += c.len_utf8();
    }
    starts
}

/// `ranges` sorted, with those that overlap joined, and an empty one that
/// touches another folded into it, so each place gets one mask.
fn merged(mut ranges: Vec<Range<usize>>) -> Vec<Range<usize>> {
    ranges.sort_by_key(|range| (range.start, range.end));
    let mut out: Vec<Range<usize>> = Vec::with_capacity(ranges.len());
    for range in ranges {
        match out.last_mut() {
            Some(last) if range.start < last.end || (range.start == last.end && (range.is_empty() || last.start == last.end)) => {
                last.end = last.end.max(range.end)
            }
            _ => out.push(range),
        }
    }
    out
}

/// The URL secrets of an argument: of a URL that starts it, read to its
/// end, and of each URL that starts inside it (`inner_url_starts`), read up
/// to the next space and also, as one URL may sit in another's query
/// (`?next=https://x/&token=t`), up to the next URL: for a URL with a
/// userinfo, the next one with a userinfo, as its userinfo may read as a
/// scheme (`u:` in `https://u:p@h`). Each space-free piece is also read
/// whole once, so the scan stays linear. A quote that ends a masked value
/// before a space or the end is kept, as it closes the quote the URL was
/// written in (`curl 'https://h/?a=1'`).
fn text_url_secrets(text: &str) -> Vec<Range<usize>> {
    let starts = inner_url_starts(text);
    let mut stops = vec![text.len(); starts.len()];
    let mut next_authority = text.len();
    for k in (0..starts.len()).rev() {
        let (start, userinfo) = starts[k];
        stops[k] = if userinfo { next_authority } else { starts.get(k + 1).map_or(text.len(), |next| next.0) };
        if userinfo {
            next_authority = start;
        }
    }
    let mut inner = Vec::new();
    let mut piece_end = 0;
    for (&(start, _), stop) in starts.iter().zip(stops) {
        if start >= piece_end {
            piece_end = text[start..].find(is_command_space).map_or(text.len(), |i| start + i);
            inner.extend(shifted(url_secrets(&text[start..piece_end]), start));
        }
        inner.extend(shifted(url_secrets(&text[start..stop.min(piece_end)]), start));
    }
    let mut secrets = url_secrets(text);
    secrets.extend(inner.into_iter().map(|secret| {
        let kept = text[secret.clone()].trim_end_matches(['\'', '"', '`']).len();
        let closes = text[secret.end..].chars().next().is_none_or(is_command_space);
        if kept > 0 && closes { secret.start..secret.start + kept } else { secret }
    }));
    merged(secrets)
}

/// The value of each `key=value` pair of a query or fragment in `span`.
fn pair_values(value: &str, span: Range<usize>, secrets: &mut Vec<Range<usize>>) {
    let mut at = span.start;
    for pair in value[span].split('&') {
        if let Some(eq) = pair.find('=').filter(|eq| eq + 1 < pair.len()) {
            secrets.push(at + eq + 1..at + pair.len());
        }
        at += pair.len() + 1;
    }
}

/// Where the userinfo and every query or fragment value of a URL sit;
/// anything else is kept as written, so the masked result compares equal
/// across languages. It takes the widest reading URL parsers give: a scheme
/// may nest (`jdbc:mysql://`), a query or fragment counts without an
/// authority too, Oracle's `jdbc:oracle:thin:user/password@` has a
/// userinfo up to its last `@`, leading control characters and spaces are
/// skipped, a tab or line break anywhere is dropped, a special scheme needs
/// no slashes and takes `\` for them, and the userinfo runs to the last `@`
/// before the first `/`, `?` or `#`, a `\` included. So `\rhttps://u:p@h`,
/// `ht\ttps://u:p@h`, `https:\\u:p@h` and `https://u:p\ss@h` all mask. The
/// ranges point at `value` as written.
fn url_secrets(value: &str) -> Vec<Range<usize>> {
    let lead = value.len() - value.trim_start_matches(|c: char| c <= ' ').len();
    let mut url = String::with_capacity(value.len());
    let mut at = Vec::with_capacity(value.len() + 1);
    for (i, c) in value[lead..].char_indices().filter(|(_, c)| !matches!(c, '\t' | '\n' | '\r')) {
        at.extend((0..c.len_utf8()).map(|k| lead + i + k));
        url.push(c);
    }
    at.push(value.len());
    parsed_url_secrets(&url)
        .into_iter()
        .map(|secret| if secret.is_empty() { at[secret.start]..at[secret.start] } else { at[secret.start]..at[secret.end - 1] + 1 })
        .collect()
}

/// A thin userinfo runs to the last `@`, yet its query is read from the
/// first `?` or `#` too, as an `@` may sit in a query value
/// (`thin:u/p@h?mail=a@b&token=t`).
fn parsed_url_secrets(value: &str) -> Vec<Range<usize>> {
    let Some((start, authority)) = url_start(value) else { return Vec::new() };
    let thin = !authority && is_thin(&value[..start]);
    let query_stop = || value[start..].find(['?', '#']).map_or(value.len(), |i| start + i);
    let (userinfo_end, query_from) = match (authority, thin) {
        (true, _) => {
            let end = value[start..].find(['/', '?', '#']).map_or(value.len(), |i| start + i);
            (end, end)
        }
        (_, true) => (value[start..].rfind('@').map_or(start, |at| start + at + 1), query_stop()),
        _ => (start, start),
    };
    let mut secrets: Vec<Range<usize>> = value[start..userinfo_end].rfind('@').map(|at| start..start + at).into_iter().collect();
    let hash = value[query_from..].find('#').map_or(value.len(), |h| query_from + h);
    if let Some(q) = value[query_from..hash].find('?') {
        pair_values(value, query_from + q + 1..hash, &mut secrets);
    }
    if hash < value.len() {
        pair_values(value, hash + 1..value.len(), &mut secrets);
    }
    merged(secrets)
}

/// `text` with each of `spans`, in order, replaced by the mask.
fn masked(text: &str, spans: &[Range<usize>]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for span in spans {
        out.push_str(&text[last..span.start]);
        out.push_str(REDACTED);
        last = span.end;
    }
    out.push_str(&text[last..]);
    out
}

/// `value` masked at `secrets`; each non-empty masked value is added to
/// `found`, as an empty one (the userinfo of `https://@h`) holds nothing.
fn masked_into(value: &str, secrets: &[Range<usize>], found: &mut Vec<String>) -> String {
    found.extend(secrets.iter().filter(|secret| !secret.is_empty()).map(|secret| value[secret.clone()].to_string()));
    masked(value, secrets)
}

fn shifted(secrets: impl IntoIterator<Item = Range<usize>>, by: usize) -> Vec<Range<usize>> {
    secrets.into_iter().map(|secret| secret.start + by..secret.end + by).collect()
}

pub(super) fn mask_url_into(value: &str, found: &mut Vec<String>) -> String {
    masked_into(value, &url_secrets(value), found)
}

/// The URL secrets in a message made of prose, such as git's stderr. Read a
/// word at a time, as `error: … ? a=b` would otherwise read as a URL's query.
pub(crate) fn mask_urls_in_message(message: &str) -> String {
    message.split_inclusive(char::is_whitespace).map(|word| masked(word, &text_url_secrets(word))).collect()
}

/// The spaces trimmed or split on inside one argument, wider than the
/// shell's separators so that `--token<NBSP>tok` still reads as a flag and
/// its value. Rust and JavaScript disagree on two whitespace characters;
/// counting both keeps the trims the same as in lib/connectorMasking.ts.
fn is_command_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

fn is_header(text: &str) -> bool {
    text.split_once(':').is_some_and(|(name, _)| is_valid_header_name(name.trim_end_matches(is_command_space)))
}

/// curl's short options that take no value. In a cluster such as `-sH`,
/// only these may come before `H`: one that takes a value takes the rest of
/// the cluster, so `-XHEAD` is `-X HEAD`.
const CURL_FLAGS_WITHOUT_VALUE: &str = "0123456789:#BGIJLMNORSVZafgijklnpqsv";

/// Where `-H`, or a cluster of short options that ends in `H`, ends.
fn header_flag_end(arg: &str) -> Option<usize> {
    let flags = arg.strip_prefix('-')?;
    let h = flags.find(|c: char| !CURL_FLAGS_WITHOUT_VALUE.contains(c))?;
    flags[h..].starts_with('H').then_some(h + 2)
}

/// Where the text attached to `-H`, or to short flags ending in `H`, starts,
/// as curl reads `-sHName: value`.
fn attached_header_start(arg: &str) -> Option<usize> {
    header_flag_end(arg).filter(|&at| at < arg.len())
}

/// The header of `-HName: value` or `-sHName: value`, curl's attached short
/// form, and where it starts.
fn attached_header(arg: &str) -> Option<(usize, &str)> {
    attached_header_start(arg).map(|at| (at, &arg[at..])).filter(|(_, header)| is_header(header))
}

/// The value of `Name: value`, past the first colon and the spaces after it.
fn header_value(header: &str) -> Option<Range<usize>> {
    let (_, rest) = header.split_once(':')?;
    let value = rest.trim_start_matches(is_command_space);
    (!value.is_empty()).then(|| header.len() - value.len()..header.len())
}

/// The value of `Name: value` when the name is credential-like. Spaces
/// before the colon are allowed.
fn header_secret(header: &str) -> Option<Range<usize>> {
    let credential = header.split_once(':').is_some_and(|(name, _)| is_credential_name(name));
    if is_header(header) && credential {
        header_value(header)
    } else {
        None
    }
}

/// A flag and its value written as one argument with a space between, as
/// in `--token tok`: the flag, and where the value starts.
fn spaced_flag(arg: &str) -> Option<(&str, usize)> {
    let (flag, rest) = arg.split_once(is_command_space)?;
    let value = rest.trim_start_matches(is_command_space);
    (flag.starts_with('-') && !value.is_empty()).then(|| (flag, arg.len() - value.len()))
}

/// An argument header's value when its name is credential-like, or the
/// whole header when no header name comes before a colon and it surely is
/// a header: given to `--header`, to a flag with `=` (`-H=tok`), or holding
/// a colon (`-H " Authorization: tok"`). `-H` is a host or a "follow links"
/// flag to other tools (`server -H localhost`, `ls -lH /tmp`), which stays
/// readable.
fn arg_header_secret(header: &str, surely: bool) -> Option<Range<usize>> {
    if is_header(header) {
        header_secret(header)
    } else if surely || header.contains(':') {
        command_header_secret(header)
    } else {
        None
    }
}

/// A header's secret in an argument, with the URL secrets of the argument,
/// as a header flag is a host flag to other tools (`-H https://u:p@h`).
fn arg_header_secrets(arg: &str, header: Option<Range<usize>>) -> Vec<Range<usize>> {
    let mut secrets = text_url_secrets(arg);
    secrets.extend(header);
    merged(secrets)
}

fn is_assignment_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

/// The value of a credential-named `NAME=value` given to a header flag, as
/// such a text is no header (`-H token=tk`).
fn header_flag_assignment(text: &str) -> Option<Range<usize>> {
    let (name, value) = text.split_once('=')?;
    (is_assignment_name(name) && is_credential_name(name) && !value.is_empty()).then(|| name.len() + 1..text.len())
}

/// A header flag's text: a header's secret, or else a credential-named
/// `NAME=value`.
fn header_flag_secret(text: &str, surely: bool) -> Option<Range<usize>> {
    arg_header_secret(text, surely).or_else(|| header_flag_assignment(text))
}

/// When the text attached to a header flag holds no secret (`-Hfoo=1`),
/// the other rules read the argument.
fn arg_secrets(arg: &str) -> Vec<Range<usize>> {
    if let Some((at, header)) = attached_command_header(arg) {
        let surely = arg[..at].ends_with('=') || arg.split(is_command_space).next() == Some("--header");
        if let Some(secret) = header_flag_secret(header, surely) {
            return arg_header_secrets(arg, Some(secret.start + at..secret.end + at));
        }
    }
    if let Some((flag, at)) = spaced_flag(arg) {
        if !flag.contains('=') && is_credential_name(flag) {
            return vec![at..arg.len()];
        }
    }
    if let Some((name, value)) = arg.split_once('=') {
        if is_assignment_name(name) {
            let secrets = if is_credential_name(name) && !value.is_empty() {
                vec![0..value.len()]
            } else {
                text_url_secrets(value)
            };
            return shifted(secrets, name.len() + 1);
        }
    }
    text_url_secrets(arg)
}

/// Where a credential sits in each of a server's arguments: the value of a
/// credential-named `--flag=value`, `--flag value` (in one argument or two)
/// or `NAME=value`, of a credential-named header after `--header`, `-H` or
/// `-sH` or attached as `-HName: value`, the whole of a header with no
/// header name there (`arg_header_secret`), and the userinfo and query
/// values of a URL.
/// Each argument comes with whether it is a flag, which ends a
/// `--flag value` before its value.
fn args_secrets<'a>(args: impl IntoIterator<Item = (&'a str, bool)>) -> Vec<Vec<Range<usize>>> {
    let (mut mask_next, mut header_next) = (false, None);
    args.into_iter()
        .map(|(arg, flag)| {
            let (secret, header) = (std::mem::take(&mut mask_next), header_next.take());
            if !flag && secret {
                return vec![0..arg.len()];
            }
            if let Some(surely) = header.filter(|_| !flag) {
                return arg_header_secrets(arg, header_flag_secret(arg, surely));
            }
            let name = arg.split(is_command_space).next().unwrap_or(arg);
            mask_next = name.starts_with('-')
                && !name.contains('=')
                && attached_header(arg).is_none()
                && is_credential_name(name);
            header_next = is_command_header_flag(arg).then_some(arg == "--header");
            arg_secrets(arg)
        })
        .collect()
}

/// Masks what `args_secrets` finds; each masked value is added to `found`.
pub(super) fn mask_args_into(args: &[String], found: &mut Vec<String>) -> Vec<String> {
    let secrets = args_secrets(args.iter().map(|arg| (arg.as_str(), arg.starts_with('-'))));
    args.iter().zip(secrets).map(|(arg, secrets)| masked_into(arg, &secrets, found)).collect()
}

/// A character of a command argument: where it starts in the argument's
/// value, the text it was written as in the command (several characters for
/// an escape), and the quoted or unquoted run it was written in.
struct CommandChar {
    at: usize,
    source: Range<usize>,
    run: usize,
}

/// `flag`: the argument starts with a `-` that no quote or backslash
/// protects.
#[derive(Default)]
struct CommandArg {
    value: String,
    chars: Vec<CommandChar>,
    flag: bool,
}

impl CommandArg {
    fn push(&mut self, c: char, source: Range<usize>, run: usize, protected: bool) {
        if self.chars.is_empty() {
            self.flag = c == '-' && !protected;
        }
        self.chars.push(CommandChar { at: self.value.len(), source, run });
        self.value.push(c);
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Quote {
    Single,
    Double,
    AnsiC,
}

/// The character an escape inside `$'...'` stands for, and how many
/// characters it takes after the backslash. Unknown escapes stay as written,
/// and a code point no `char` can hold reads as U+FFFD. As bash pairs each
/// backslash with the next character before decoding, `\c` before a quote
/// or a lone backslash stays as written, so the quote still closes, and
/// `\c\\` is one escape.
fn ansi_c_escape(after: &[(usize, char)]) -> Option<(char, usize)> {
    let first = after.first()?.1;
    let simple = match first {
        '\\' | '\'' | '"' => Some(first),
        'n' => Some('\n'),
        't' => Some('\t'),
        'r' => Some('\r'),
        'a' => Some('\u{7}'),
        'b' => Some('\u{8}'),
        'e' | 'E' => Some('\u{1b}'),
        'f' => Some('\u{c}'),
        'v' => Some('\u{b}'),
        '?' => Some('?'),
        _ => None,
    };
    if let Some(c) = simple {
        return Some((c, 1));
    }
    if first == 'c' {
        let rest: Vec<char> = after.iter().skip(1).take(2).map(|(_, c)| *c).collect();
        return match rest[..] {
            ['\\', '\\', ..] => Some(('\u{1c}', 3)),
            [control, ..] if control.is_ascii() && !matches!(control, '\'' | '\\') => {
                let code = if control == '?' { 0x7f } else { control.to_ascii_uppercase() as u8 & 0x1f };
                Some((char::from(code), 2))
            }
            _ => None,
        };
    }
    let (radix, max, skip) = match first {
        'x' => (16, 2, 1),
        'u' => (16, 4, 1),
        'U' => (16, 8, 1),
        '0'..='7' => (8, 3, 0),
        _ => return None,
    };
    let digits: String = after[skip..].iter().map(|(_, c)| *c).take_while(|c| c.is_digit(radix)).take(max).collect();
    let code = u32::from_str_radix(&digits, radix).ok()?;
    Some((char::from_u32(code).unwrap_or('\u{fffd}'), skip + digits.len()))
}

/// Splits a command into arguments as a shell does, without expanding `$`:
/// a space, tab or newline outside quotes separates arguments (other
/// Unicode spaces, as for bash, stay inside one), `'...'` is literal,
/// `"..."` and `$"..."` take the escapes `\"`, `\\`, `\$` and `` \` ``,
/// `$'...'` takes bash's escapes (`\n`, `\t`, `\e`, `\cX`, `\xHH`,
/// `\uHHHH`, `\UHHHHHHHH`, octal `\NNN` and the others of
/// `ansi_c_escape`), a backslash outside quotes escapes the next character,
/// a backslash before a line break (outside quotes or in `"..."`) joins the
/// lines, and parts written side by side make one argument. An
/// unterminated quote runs to the end of the command.
fn split_command(command: &str) -> Vec<CommandArg> {
    let chars: Vec<(usize, char)> = command.char_indices().collect();
    let char_at = |k: usize| chars.get(k).map(|(_, c)| *c);
    let mut args = Vec::new();
    let mut arg: Option<CommandArg> = None;
    let (mut quote, mut run, mut k) = (None, 0, 0);
    while let Some(&(i, c)) = chars.get(k) {
        let next = char_at(k + 1);
        let joins = c == '\\' && matches!(quote, None | Some(Quote::Double));
        let line_break = match (next, char_at(k + 2)) {
            (Some('\n'), _) => 2,
            (Some('\r'), Some('\n')) => 3,
            _ => 0,
        };
        if joins && line_break > 0 {
            k += line_break;
            continue;
        }
        let opens = match (quote, c, next) {
            (None, '\'', _) => Some((Quote::Single, 1)),
            (None, '"', _) => Some((Quote::Double, 1)),
            (None, '$', Some('\'')) => Some((Quote::AnsiC, 2)),
            (None, '$', Some('"')) => Some((Quote::Double, 2)),
            _ => None,
        };
        if let Some((opened, len)) = opens {
            quote = Some(opened);
            run += 1;
            arg.get_or_insert_with(CommandArg::default);
            k += len;
            continue;
        }
        let closes = matches!((quote, c), (Some(Quote::Single | Quote::AnsiC), '\'') | (Some(Quote::Double), '"'));
        if closes {
            quote = None;
            run += 1;
            k += 1;
            continue;
        }
        if quote.is_none() && matches!(c, ' ' | '\t' | '\n') {
            args.extend(arg.take());
            k += 1;
            continue;
        }
        let escaped = match (quote, c, next) {
            (None, '\\', Some(n)) => Some((n, 1)),
            (Some(Quote::Double), '\\', Some(n)) if matches!(n, '"' | '\\' | '$' | '`') => Some((n, 1)),
            (Some(Quote::AnsiC), '\\', _) => ansi_c_escape(&chars[k + 1..]),
            _ => None,
        };
        let (value, len) = escaped.map_or((c, 1), |(value, taken)| (value, 1 + taken));
        let end = chars.get(k + len).map_or(command.len(), |(j, _)| *j);
        arg.get_or_insert_with(CommandArg::default).push(value, i..end, run, quote.is_some() || len > 1);
        k += len;
    }
    args.extend(arg);
    args
}

/// `--header`, `-H`, or short flags ending in `H`, such as `-sH`.
fn is_command_header_flag(arg: &str) -> bool {
    arg == "--header" || header_flag_end(arg) == Some(arg.len())
}

/// The header attached to `--header=`, `-H=`, `-H` or `-sH`, or written
/// after a header flag and a space in the same argument, and where it
/// starts. Failing closed, anything attached to `-H` or `-sH` counts.
fn attached_command_header(arg: &str) -> Option<(usize, &str)> {
    if let Some((flag, header)) = arg.split_once('=').filter(|(flag, _)| is_command_header_flag(flag)) {
        return Some((flag.len() + 1, header));
    }
    if let Some((_, at)) = spaced_flag(arg).filter(|(flag, _)| is_command_header_flag(flag)) {
        return Some((at, &arg[at..]));
    }
    attached_header_start(arg).map(|at| (at, &arg[at..]))
}

/// A command header's value whatever its name: past the first colon, or,
/// failing closed, the whole header when no header name comes before a
/// colon (`API_KEY=abc:def`).
fn command_header_secret(header: &str) -> Option<Range<usize>> {
    if is_header(header) {
        header_value(header)
    } else {
        (!header.trim_matches(is_command_space).is_empty()).then(|| 0..header.len())
    }
}

/// `args_secrets`, plus a header rule that fails closed: a header given to
/// `--header`, `-H` or `-sH` in the next argument or in the same one is
/// masked whatever its name, and an unquoted space may have split its value
/// (`--header Authorization: Bearer tok`), so every argument after it is
/// masked whole up to the next flag (`CommandArg::flag`). Failing closed,
/// a header flag starts the run even when it was masked whole as a
/// credential's value (`--no-token "-H" "Authorization: tok"`), and then
/// keeps its whole mask.
fn command_secrets(args: &[CommandArg]) -> Vec<Vec<Range<usize>>> {
    let mut secrets = args_secrets(args.iter().map(|arg| (arg.value.as_str(), arg.flag)));
    let (mut header_next, mut in_header) = (false, false);
    for (arg, secrets) in args.iter().zip(secrets.iter_mut()) {
        let value = arg.value.as_str();
        if !arg.flag && std::mem::take(&mut header_next) {
            in_header = true;
            *secrets = command_header_secret(value).into_iter().collect();
        } else if !arg.flag && in_header {
            *secrets = vec![0..value.len()];
        } else {
            header_next = is_command_header_flag(value);
            let attached = attached_command_header(value);
            in_header = attached.is_some();
            if let Some((at, header)) = attached.filter(|_| *secrets != [0..value.len()]) {
                *secrets = shifted(command_header_secret(header), at);
            }
        }
    }
    secrets
}

/// A stdio command lands on argv like arguments, and may be written as
/// `TOKEN=x node`: it is split as a shell would (`split_command`) and
/// masked by `command_secrets`. The command is kept as written, quotes,
/// escapes and whitespace included; a masked value is replaced by the mask
/// once per quoted or unquoted run it was written in, so `"a"b` masks as
/// `"••••"••••`, and an empty one (the userinfo of `https://@h`) gets the
/// mask where it stands, as in `mask_args_into`. Each non-empty masked
/// value is added to `found` as the server would receive it, and to
/// `written` as the command spells it when that differs (`a"b` for `ab`).
/// `maskCommand` in lib/connectorMasking.ts does the same.
pub(super) fn mask_command_into(command: &str, found: &mut Vec<String>, written: &mut Vec<String>) -> String {
    let args = split_command(command);
    let mut spans: Vec<Range<usize>> = Vec::new();
    for (arg, secrets) in args.iter().zip(command_secrets(&args)) {
        let mut k = 0;
        for secret in secrets {
            while arg.chars.get(k).is_some_and(|c| c.at < secret.start) {
                k += 1;
            }
            if secret.is_empty() {
                let at = arg.chars.get(k).map(|c| c.source.start).or_else(|| arg.chars.last().map(|c| c.source.end));
                spans.extend(at.map(|at| at..at));
                continue;
            }
            let value = &arg.value[secret.clone()];
            found.push(value.to_string());
            let source_start = arg.chars[k].source.start;
            let mut run = None;
            while let Some(c) = arg.chars.get(k).filter(|c| c.at < secret.end) {
                match spans.last_mut() {
                    Some(span) if run == Some(c.run) => span.end = c.source.end,
                    _ => spans.push(c.source.clone()),
                }
                run = Some(c.run);
                k += 1;
            }
            let source = &command[source_start..arg.chars[k - 1].source.end];
            if source != value {
                written.push(source.to_string());
            }
        }
    }
    masked(command, &spans)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn a_header_name_holds_letters_digits_and_dashes_only() {
        for (name, valid) in [("", false), ("X_Key", false), ("X-Key ", false), ("Clé", false), ("X-Api-Key2", true)] {
            assert_eq!(is_valid_header_name(name), valid, "{name:?}");
        }
    }

    const MASKING: &str = include_str!("../../../../../packages/shared/src/fixtures/connectorMasking.json");

    #[test]
    fn an_empty_range_that_touches_another_gets_one_mask() {
        assert_eq!(merged(vec![4..4, 1..4]), vec![1..4]);
        assert_eq!(merged(vec![4..6, 4..4]), vec![4..6]);
        assert_eq!(merged(vec![4..4, 4..4]), vec![4..4]);
        assert_eq!(merged(vec![1..2, 3..3]), vec![1..2, 3..3]);
        assert_eq!(merged(vec![1..3, 3..5]), vec![1..3, 3..5]);
    }

    /// The whole input takes about as long as eight runs of an eighth of it when
    /// the work is linear, and up to 8 times as long when it is quadratic. Both
    /// sides take turns and their fastest runs count, so a busy machine slows
    /// both alike.
    fn assert_linear(repeats: usize, run: impl Fn(usize)) {
        let timed = |runs: usize| {
            let start = std::time::Instant::now();
            (0..runs).for_each(|_| run(repeats / runs));
            start.elapsed()
        };
        let (mut parts, mut whole) = (timed(8), timed(1));
        for _ in 0..20 {
            if whole < parts * 2 {
                return;
            }
            (parts, whole) = (parts.min(timed(8)), whole.min(timed(1)));
        }
        panic!("{whole:?} for the whole input, {parts:?} for its eighths");
    }

    #[test]
    fn masking_a_long_command_with_many_credentials_stays_linear() {
        assert_linear(30_000, |repeats| {
            let command = format!("node https://h/?{}", "a=1&".repeat(repeats));
            let masked = mask_command_into(&command, &mut Vec::new(), &mut Vec::new());
            assert_eq!(masked.matches(REDACTED).count(), repeats);
        });
    }

    #[test]
    fn finding_urls_inside_a_long_argument_stays_linear() {
        for (part, repeats, masks_per_part) in
            [("a:", 60_000, 0), (",https://u:p@h", 10_000, 1), ("=a:b:c", 20_000, 0), (" https://u:p@h?a=1", 10_000, 2)]
        {
            assert_linear(repeats, |repeats| {
                let masked = mask_args_into(&[format!("x{}", part.repeat(repeats))], &mut Vec::new());
                assert_eq!(masked[0].matches(REDACTED).count(), repeats * masks_per_part);
            });
        }
    }

    #[test]
    fn masking_agrees_with_the_shared_samples() {
        let samples: Value = serde_json::from_str(MASKING).unwrap();
        let listed = |case: &Value, key: &str| -> Option<Vec<String>> { case.get(key).map(|v| serde_json::from_value(v.clone()).unwrap()) };
        for case in samples["args"].as_array().unwrap() {
            let input: Vec<String> = serde_json::from_value(case["in"].clone()).unwrap();
            let expected: Vec<String> = serde_json::from_value(case["out"].clone()).unwrap();
            let mut found = Vec::new();
            assert_eq!(mask_args_into(&input, &mut found), expected, "{input:?}");
            if let Some(expected) = listed(case, "found") {
                assert_eq!(found, expected, "{input:?}");
            }
        }
        for case in samples["urls"].as_array().unwrap() {
            let mut found = Vec::new();
            assert_eq!(mask_url_into(case["in"].as_str().unwrap(), &mut found), case["out"].as_str().unwrap());
            if let Some(expected) = listed(case, "found") {
                assert_eq!(found, expected, "{case}");
            }
        }
        for case in samples["commands"].as_array().unwrap() {
            let (mut found, mut written) = (Vec::new(), Vec::new());
            assert_eq!(mask_command_into(case["in"].as_str().unwrap(), &mut found, &mut written), case["out"].as_str().unwrap());
            if let Some(expected) = listed(case, "found") {
                assert_eq!(found, expected, "{case}");
                assert_eq!(written, listed(case, "written").unwrap_or_default(), "{case}");
            }
        }
    }
}
