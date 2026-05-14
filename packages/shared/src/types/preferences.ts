import { z } from "zod";

export const PreferenceKeySchema = z.enum([
  "ui.theme",
  "ui.sidebar_width",
  "workspace.default_agent",
]);

export type PreferenceKey = z.infer<typeof PreferenceKeySchema>;

export const PreferenceSchema = z.object({
  key: PreferenceKeySchema,
  value: z.unknown(),
  updatedAt: z.string().datetime(),
});

export type Preference = z.infer<typeof PreferenceSchema>;

export type PreferenceValueMap = {
  "ui.theme": "light" | "dark" | "system";
  "ui.sidebar_width": number;
  "workspace.default_agent": string;
};
