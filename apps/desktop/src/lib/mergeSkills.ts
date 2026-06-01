import type { Skill } from "@atelier/shared";

export type LocalSkill = {
  name: string;
  scope: "user" | "project";
  description: string;
  hash: string;
};

export type LocationStatus = { present: boolean; hash: string | null };
export type SkillBadge = "available" | "installed" | "update" | "local";

export type MergedSkill = {
  name: string;
  description: string;
  server?: LocationStatus;
  user?: LocationStatus;
  project?: LocationStatus;
  badge: SkillBadge;
};

type ServerSkill = Pick<Skill, "name" | "description" | "contentHash">;

function badgeFor(serverHash: string | undefined, localHash: string | undefined): SkillBadge {
  if (serverHash === undefined) return "local";
  if (localHash === undefined) return "available";
  return localHash === serverHash ? "installed" : "update";
}

export function mergeSkills(server: ServerSkill[], local: LocalSkill[]): MergedSkill[] {
  const names = new Set<string>([...server.map((s) => s.name), ...local.map((l) => l.name)]);
  const serverByName = new Map(server.map((s) => [s.name, s]));
  const rows: MergedSkill[] = [];

  for (const name of names) {
    const srv = serverByName.get(name);
    const user = local.find((l) => l.name === name && l.scope === "user");
    const project = local.find((l) => l.name === name && l.scope === "project");
    const description = srv?.description ?? project?.description ?? user?.description ?? "";
    const localHash = project?.hash ?? user?.hash;
    rows.push({
      name,
      description,
      server: srv ? { present: true, hash: srv.contentHash } : undefined,
      user: user ? { present: true, hash: user.hash } : undefined,
      project: project ? { present: true, hash: project.hash } : undefined,
      badge: badgeFor(srv?.contentHash, localHash),
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
