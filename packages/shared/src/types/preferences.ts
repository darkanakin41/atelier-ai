import { z } from "zod";

export const PreferenceKeySchema = z.enum([
  "ui.theme",
  "ui.sidebar_width",
  "workspace.default_agent",
]);

export type PreferenceKey = z.infer<typeof PreferenceKeySchema>;

export const PreferenceSchema = z
  .object({
    key: PreferenceKeySchema,
    value: z.union([z.string(), z.number(), z.boolean()]),
    updatedAt: z.string().datetime(),
  })
  .and(
    z.discriminatedUnion("key", [
      z.object({ key: z.literal("ui.theme"), value: z.enum(["light", "dark", "system"]) }),
      z.object({ key: z.literal("ui.sidebar_width"), value: z.number() }),
      z.object({ key: z.literal("workspace.default_agent"), value: z.string().min(1) }),
    ]),
  );

export type Preference = z.infer<typeof PreferenceSchema>;

export type PreferenceValueMap = {
  "ui.theme": "light" | "dark" | "system";
  "ui.sidebar_width": number;
  "workspace.default_agent": string;
};
