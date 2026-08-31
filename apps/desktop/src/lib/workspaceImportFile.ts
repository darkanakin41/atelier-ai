import { AGENTS, ENV_KEY_PATTERN, type AgentId } from "@/lib/agents";

export const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

export type WorkspaceImportData = {
  name: string;
  folder: string;
  agentId: AgentId;
  remoteHost?: string;
  env?: Record<string, string>;
  setup?: string;
  run?: string;
};

export type WorkspaceImportResult =
  | { ok: true; data: WorkspaceImportData; droppedInvalidEnvKeys: string[] }
  | { ok: false; error: string };

// Process-hijacking (or agent-redirecting) variables an imported file must
// not be able to set on the spawned agent process — best-effort defense in
// depth, not a substitute for the confirmation step callers show before
// creating the workspace. Compared case-insensitively: Windows' own env
// vars are case-insensitive (its canonical spelling is "Path", not "PATH"),
// so an exact-match check would be trivially bypassed on this app's primary
// platform.
const DANGEROUS_ENV_KEYS = new Set([
  "PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT", "NODE_OPTIONS", "NODE_PATH",
  "GIT_SSH_COMMAND", "GIT_SSH", "GIT_EXTERNAL_DIFF", "GIT_PAGER", "GIT_EDITOR", "GIT_PROXY_COMMAND",
  "BROWSER", "EDITOR", "VISUAL", "PAGER", "SHELL", "BASH_ENV",
  "PATHEXT", "COMSPEC", "PSMODULEPATH",
  "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE",
  "ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN",
]);
function isDangerousEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return DANGEROUS_ENV_KEYS.has(upper) || upper.startsWith("DYLD_") || upper.startsWith("GIT_CONFIG_");
}

// Parses and validates an exported workspace JSON file — shared by
// ImportWorkspaceButton (scoped to a project) and the Dashboard's top-level
// import action (which resolves its own project from the file's folder).
export function parseWorkspaceImportFile(raw: string): WorkspaceImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as Record<string, unknown>).version !== 1 ||
    typeof (parsed as Record<string, unknown>).name !== "string" ||
    typeof (parsed as Record<string, unknown>).folder !== "string"
  ) {
    return { ok: false, error: "The file is missing required fields (name, folder)." };
  }
  const { name, folder, agentId, remoteHost, env, setup, run } = parsed as {
    name: string;
    folder: string;
    agentId: unknown;
    remoteHost?: unknown;
    env?: unknown;
    setup?: unknown;
    run?: unknown;
  };
  if (typeof agentId !== "string" || !(agentId in AGENTS)) {
    return { ok: false, error: `Unknown agent "${String(agentId)}".` };
  }
  // External file is a trust boundary: keep only string-valued env entries,
  // and drop any that could hijack the spawned process (see DANGEROUS_ENV_KEYS).
  const filteredEnv =
    env && typeof env === "object"
      ? (Object.fromEntries(
          Object.entries(env as Record<string, unknown>).filter(
            ([k, v]) => typeof v === "string" && !isDangerousEnvKey(k),
          ),
        ) as Record<string, string>)
      : undefined;
  const resolvedRemoteHost = typeof remoteHost === "string" ? remoteHost : undefined;
  // A remote workspace injects env as shell `export` statements (see
  // agents.ts's remoteEnvExports), which silently drops any key that isn't a
  // valid POSIX shell identifier — surface those here instead, so the caller
  // can warn the user rather than the var just vanishing (issue #422 part 3).
  // Local workspaces have no such constraint (cmd.env() accepts any key).
  const droppedInvalidEnvKeys = resolvedRemoteHost
    ? Object.keys(filteredEnv ?? {}).filter((key) => !ENV_KEY_PATTERN.test(key))
    : [];
  const cleanEnv = filteredEnv && Object.keys(filteredEnv).length > 0 ? filteredEnv : undefined;
  return {
    ok: true,
    data: {
      name,
      folder,
      agentId: agentId as AgentId,
      remoteHost: resolvedRemoteHost,
      env: cleanEnv,
      setup: typeof setup === "string" ? setup : undefined,
      run: typeof run === "string" ? run : undefined,
    },
    droppedInvalidEnvKeys,
  };
}

// Summarizes what a parsed import is about to do, verbatim, for the
// confirmation shown before creating the workspace — the folder/host/env
// keys/commands all come straight from the external file, so the user sees
// exactly what they're accepting rather than the import silently deciding
// on their behalf.
export function describeWorkspaceImport(data: WorkspaceImportData): string {
  const lines = [`Folder: ${data.folder}`];
  if (data.remoteHost) lines.push(`Host: ${data.remoteHost}`);
  if (data.env && Object.keys(data.env).length > 0) lines.push(`Sets env vars: ${Object.keys(data.env).join(", ")}`);
  if (data.setup) lines.push(`Setup command: ${data.setup}`);
  if (data.run) lines.push(`Run command: ${data.run}`);
  return lines.join("\n");
}
