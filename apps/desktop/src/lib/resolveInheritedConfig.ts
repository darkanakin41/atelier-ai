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

// Three-tier cascade, base to most specific: the global setting
// (settings.defaultLaunchOptions) -> project launch defaults -> workspace
// launch defaults, each overriding the previous per-field — same "override
// wins when present" rule as resolveLaunchOptions (this cascade's own result
// -> per-launch override), so a workspace with no launchDefaults at all
// falls all the way back to the project's, and a project with none falls
// back to the global setting; a workspace that only sets e.g. `model` still
// inherits `planMode`/`extraArgs` from whichever tier below it sets them.
export function resolveInheritedLaunchDefaults(
  globalDefaults: LaunchOptions | undefined,
  projectDefaults: LaunchOptions | undefined,
  workspaceDefaults: LaunchOptions | undefined,
): LaunchOptions {
  return resolveLaunchOptions(resolveLaunchOptions(globalDefaults, projectDefaults), workspaceDefaults);
}
