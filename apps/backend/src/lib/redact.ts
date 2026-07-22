type RedactionRule = {
  type: string;
  pattern: RegExp;
};

// Cheap gate that lets the common case (no secret-shaped text in a chunk)
// skip the full pattern set entirely — the individual patterns below are
// each specific enough that this combined test can't false-negative on
// anything they'd match.
const PREFILTER = /BEGIN|AKIA|xox|glpat|ghp_|gho_|ghu_|ghs_|ghr_|eyJ|SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE/i;

const RULES: RedactionRule[] = [
  { type: "aws-access-key", pattern: /AKIA[0-9A-Z]{16}/g },
  { type: "aws-secret-key", pattern: /aws_secret_access_key\s*=\s*\S+/gi },
  { type: "github-token", pattern: /gh[pousr]_[A-Za-z0-9]{36}/g },
  { type: "gitlab-token", pattern: /glpat-[\w-]{20}/g },
  {
    type: "private-key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { type: "jwt", pattern: /eyJ[\w-]+\.[\w-]+\.[\w-]+/g },
  { type: "slack-token", pattern: /xox[baprs]-[\w-]+/g },
  {
    // Negative lookahead skips values other rules already redacted above —
    // e.g. a `TOKEN=ghp_...` line where github-token already masked the
    // value — so the key name isn't double-matched and downgraded to
    // "generic".
    type: "generic",
    pattern: /((?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE)[A-Z0-9_]*\s*=\s*)(?!\[redacted:)\S+/gi,
  },
];

export function redact(text: string): string {
  if (!PREFILTER.test(text)) return text;

  let result = text;
  for (const rule of RULES) {
    result =
      rule.type === "generic"
        ? result.replace(rule.pattern, (_match, keyPart: string) => `${keyPart}[redacted:generic]`)
        : result.replace(rule.pattern, `[redacted:${rule.type}]`);
  }
  return result;
}
