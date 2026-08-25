export type LocalSkill = {
  name: string;
  scope: "user" | "project";
  description: string;
  hash: string;
};

export type LocationStatus = { present: boolean; hash: string | null };
export type SkillBadge = "local";

export type MergedSkill = {
  name: string;
  description: string;
  user?: LocationStatus;
  project?: LocationStatus;
  badge: SkillBadge;
};

export function mergeSkills(local: LocalSkill[]): MergedSkill[] {
  const names = new Set<string>(local.map((l) => l.name));
  const rows: MergedSkill[] = [];

  for (const name of names) {
    const user = local.find((l) => l.name === name && l.scope === "user");
    const project = local.find((l) => l.name === name && l.scope === "project");
    const description = project?.description ?? user?.description ?? "";
    rows.push({
      name,
      description,
      user: user ? { present: true, hash: user.hash } : undefined,
      project: project ? { present: true, hash: project.hash } : undefined,
      badge: "local",
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
