import { z } from "zod";

export const SkillFileSchema = z.object({
  relPath: z.string().min(1),
  content: z.string(), // base64-encoded file bytes
  mode: z.number().int().optional(),
});

export const SkillSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  description: z.string(),
  contentHash: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const SkillTreeSchema = SkillSchema.extend({
  files: z.array(SkillFileSchema),
});

export const CreateSkillSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  files: z.array(SkillFileSchema).min(1),
});

export type SkillFile = z.infer<typeof SkillFileSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type SkillTree = z.infer<typeof SkillTreeSchema>;
export type CreateSkill = z.infer<typeof CreateSkillSchema>;
