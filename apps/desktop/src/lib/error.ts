export function parseError(e: unknown): string {
  if (e !== null && typeof e === "object" && "message" in e) {
    const msg = (e as { message: unknown }).message;
    if (typeof msg === "string") return msg;
  }
  return String(e);
}

function hasErrorCode(e: unknown, code: string): boolean {
  return e !== null && typeof e === "object" && (e as { code?: unknown }).code === code;
}

export function isParseError(e: unknown): boolean {
  return hasErrorCode(e, "parse_error");
}

export function isBinaryFileError(e: unknown): boolean {
  return isParseError(e);
}

export function isNotFoundError(e: unknown): boolean {
  return hasErrorCode(e, "not_found");
}

export function isDivergedPullError(e: unknown): boolean {
  return hasErrorCode(e, "git_diverged");
}
