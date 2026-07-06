import { z } from "zod";

const isSafeRelPath = (relPath: string): boolean => {
  // A Windows client can submit drive-rooted ("C:\") or backslash paths to a POSIX
  // backend; blocking them prevents host filesystem traversal when these skill files
  // are later materialized to disk.
  if (relPath.startsWith("/") || relPath.startsWith("\\")) return false;
  if (/^[a-zA-Z]:/.test(relPath)) return false;
  return !relPath.split(/[/\\]/).includes("..");
};

// Base64 encoding inflates size by ~4/3; 10 MB of source bytes is ~13.4M base64 chars.
const MAX_CONTENT_LENGTH = 14_000_000;

export const SkillFileSchema = z.object({
  relPath: z
    .string()
    .min(1)
    .refine(isSafeRelPath, {
      message: "relPath must be relative and may not contain '..' segments",
    }),
  content: z.string().max(MAX_CONTENT_LENGTH), // base64-encoded file bytes
  mode: z.number().int().nullish(),
});

export const SkillSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  contentHash: z.string().min(1).max(256),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const SkillTreeSchema = SkillSchema.extend({
  files: z.array(SkillFileSchema),
});

export const CreateSkillSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  files: z.array(SkillFileSchema).min(1).max(1000),
});

export type SkillFile = z.infer<typeof SkillFileSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type SkillTree = z.infer<typeof SkillTreeSchema>;
export type CreateSkill = z.infer<typeof CreateSkillSchema>;
