export type LocalSkill = {
  name: string;
  scope: "user" | "project" | "plugin";
  description: string;
  hash: string;
  pluginName?: string;
  pluginMarketplace?: string;
};

export type LocationStatus = { present: boolean; hash: string | null };
export type PluginStatus = LocationStatus & { plugin: string; source: string };
export type SkillBadge = "local" | "plugin";

export type MergedSkill = {
  name: string;
  description: string;
  user?: LocationStatus;
  project?: LocationStatus;
  plugin?: PluginStatus;
  badge: SkillBadge;
};

export function mergeSkills(local: LocalSkill[]): MergedSkill[] {
  const names = new Set<string>(local.map((l) => l.name));
  const rows: MergedSkill[] = [];

  for (const name of names) {
    const user = local.find((l) => l.name === name && l.scope === "user");
    const project = local.find((l) => l.name === name && l.scope === "project");
    const plugin = local.find((l) => l.name === name && l.scope === "plugin");
    const description = project?.description ?? user?.description ?? plugin?.description ?? "";
    rows.push({
      name,
      description,
      user: user ? { present: true, hash: user.hash } : undefined,
      project: project ? { present: true, hash: project.hash } : undefined,
      plugin: plugin
        ? {
            present: true,
            hash: plugin.hash,
            plugin: plugin.pluginName ?? "",
            source: plugin.pluginName && plugin.pluginMarketplace ? `${plugin.pluginName} (${plugin.pluginMarketplace})` : "",
          }
        : undefined,
      badge: user || project ? "local" : "plugin",
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

// Mirrors mergeSkills' own precedence (project > user > plugin) for badge and
// description, so the scope used to load/edit a skill always matches what
// the row visibly displays — a skill present in both a local scope and a
// plugin must resolve to its editable local copy, not the plugin's.
export function skillScope(skill: Pick<MergedSkill, "user" | "project" | "plugin">): "user" | "project" | "plugin" {
  if (skill.project?.present) return "project";
  if (skill.user?.present) return "user";
  if (skill.plugin?.present) return "plugin";
  return "user";
}
