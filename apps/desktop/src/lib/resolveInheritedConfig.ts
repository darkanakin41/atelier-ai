import { resolveLaunchOptions, type LaunchOptions } from "@/lib/agents";

// Project env is the base layer; a workspace's own env overrides it per key
// (a workspace that sets the same key as its project wins on that key,
// unset keys still inherit). Mirrors resolveInheritedLaunchDefaults below.
export function resolveInheritedEnv(
  projectEnv: Record<string, string> | undefined,
  workspaceEnv: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!projectEnv && !workspaceEnv) return undefined;
  return { ...projectEnv, ...workspaceEnv };
}

// Project launch defaults are the base layer a workspace's own defaults
// override per field — same per-field "override wins when present" rule as
// resolveLaunchOptions (workspace defaults -> session override), so a
// workspace with no launchDefaults at all falls all the way back to the
// project's, and a workspace that only sets e.g. `model` still inherits the
// project's `planMode`/`extraArgs`.
export function resolveInheritedLaunchDefaults(
  projectDefaults: LaunchOptions | undefined,
  workspaceDefaults: LaunchOptions | undefined,
): LaunchOptions {
  return resolveLaunchOptions(projectDefaults, workspaceDefaults);
}
