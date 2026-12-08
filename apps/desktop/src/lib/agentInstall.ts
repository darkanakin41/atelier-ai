import type { AgentId } from "@/lib/agents";
import { isWindowsHost } from "@/lib/platform";
import recipes from "@/lib/agentRecipes.json";

export type VersionRuleKind = "latest" | "stable" | "pinned";

export type AgentVersionRule = { kind: "latest" } | { kind: "stable" } | { kind: "pinned"; version: string };

export type SyncPlatform = "posix" | "windows";

export type SyncAction = "install" | "update";

type PlatformRecipe = {
  install: Partial<Record<VersionRuleKind, string>>;
  update?: Partial<Record<VersionRuleKind, string>>;
};

type AgentRecipe = {
  docsUrl: string;
  rules: VersionRuleKind[];
  pinDisablesAutoUpdater?: boolean;
  manualCommand?: string;
  posix?: PlatformRecipe;
  windows?: PlatformRecipe;
};

// The Rust side (commands/agent_sync.rs) embeds the same file and builds the
// command it runs from it, so what the review shows is what runs.
const RECIPES = recipes as Record<AgentId, AgentRecipe>;

const VERSION_PATTERN = /^\d+(\.\d+){1,3}(-[0-9A-Za-z.]+)?$/;

export function isValidVersion(version: string): boolean {
  return VERSION_PATTERN.test(version);
}

export function agentDocsUrl(agentId: AgentId): string {
  return RECIPES[agentId].docsUrl;
}

export function versionRulesFor(agentId: AgentId): VersionRuleKind[] {
  return RECIPES[agentId].rules;
}

export function pinDisablesAutoUpdater(agentId: AgentId): boolean {
  return RECIPES[agentId].pinDisablesAutoUpdater === true;
}

// null: Atelier has no installer it can run for this agent on this platform.
export function syncCommand(
  agentId: AgentId,
  action: SyncAction,
  rule: AgentVersionRule,
  platform: SyncPlatform,
): string | null {
  const recipe = RECIPES[agentId][platform];
  if (!recipe) return null;
  const template = (action === "update" ? recipe.update?.[rule.kind] : undefined) ?? recipe.install[rule.kind];
  if (!template) return null;
  if (rule.kind !== "pinned") return template;
  return isValidVersion(rule.version) ? template.replace("{version}", rule.version) : null;
}

export function installHint(agentId: AgentId, platform: SyncPlatform): { command: string | null; docsUrl: string } {
  const recipe = RECIPES[agentId];
  return {
    command: syncCommand(agentId, "install", { kind: "latest" }, platform) ?? recipe.manualCommand ?? null,
    docsUrl: recipe.docsUrl,
  };
}

// Windows remotes are not supported: detection and sync run a POSIX shell
// over SSH, so a remote host is always posix.
export function machinePlatform(host: string | undefined): SyncPlatform {
  return !host && isWindowsHost() ? "windows" : "posix";
}
