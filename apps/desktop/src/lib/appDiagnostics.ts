import { invoke } from "@tauri-apps/api/core";

export type AppDiagnostics = {
  version: string;
  commitHash: string;
  os: string;
  osVersion: string;
  arch: string;
  configDir: string | null;
};

export function fetchAppDiagnostics(): Promise<AppDiagnostics> {
  return invoke<{
    version: string;
    commit_hash: string;
    os: string;
    os_version: string;
    arch: string;
    config_dir: string | null;
  }>("get_app_diagnostics").then((d) => ({
    version: d.version,
    commitHash: d.commit_hash,
    os: d.os,
    osVersion: d.os_version,
    arch: d.arch,
    configDir: d.config_dir,
  }));
}

// The text block "Copy diagnostics" puts on the clipboard — plain lines
// rather than JSON, since it's meant to be pasted straight into a bug report.
export function formatAppDiagnostics(d: AppDiagnostics): string {
  return [
    `Atelier ${d.version} (${d.commitHash})`,
    `OS: ${d.os} ${d.osVersion} (${d.arch})`,
    `Config: ${d.configDir ?? "unknown"}`,
  ].join("\n");
}
