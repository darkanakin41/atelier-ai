import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export type NpmScript = { name: string; command: string };
export type NpmScriptsData = { package_manager: string; scripts: NpmScript[] };
export type RunConfig = { run_command: string; run_args_prefix: string[] };

// Shared by WorkspacePanel's tools section and the command palette's "!"
// scripts mode — both need the same npm-scripts listing and the OS run-config
// needed to invoke one locally.
export function fetchNpmScripts(folder: string, remoteHost: string | undefined): Promise<NpmScriptsData> {
  const [cmd, args] = localOrRemote(remoteHost, "read_npm_scripts", "read_remote_npm_scripts", { folder });
  return invoke<NpmScriptsData>(cmd, args);
}

// read_run_config is a pure constant on the Rust side — no args, same result
// regardless of workspace.
export function fetchRunConfig(): Promise<RunConfig> {
  return invoke<RunConfig>("read_run_config");
}

export function fetchMakeTargets(folder: string, remoteHost: string | undefined): Promise<string[]> {
  const [cmd, args] = localOrRemote(remoteHost, "read_make_targets", "read_remote_make_targets", { folder });
  return invokeList<string>(cmd, args);
}
