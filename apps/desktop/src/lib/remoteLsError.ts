export type RemoteLsErrorKind = "not-found" | "permission-denied" | "unreachable";

// remote_ls only returns a string: a dedicated "Can't read this folder —
// permission denied" message for a folder the user can't list, find's raw
// stderr for other remote failures, or ssh's own stderr for transport/auth
// failures (which can also say "Permission denied (publickey)").
export function classifyRemoteLsError(message: string): RemoteLsErrorKind {
  const lower = message.toLowerCase();
  if (lower.includes("can't read this folder")) return "permission-denied";
  if (lower.includes("no such file or directory")) return "not-found";
  return "unreachable";
}

export function describeRemoteLsError(kind: RemoteLsErrorKind, host: string, path: string): string {
  switch (kind) {
    case "not-found":
      return `${path} doesn't exist on ${host}.`;
    case "permission-denied":
      return "Permission denied — you can't list this folder as this user.";
    case "unreachable":
      return `Can't reach ${host}.`;
  }
}
