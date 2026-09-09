import { invoke } from "@tauri-apps/api/core";

export function resolveSkillPath(folder: string, scope: "user" | "project" | "plugin", name: string): Promise<string> {
  return invoke<string>("skill_path", { folder, scope, name });
}
