// Raycast-style prefixes: the first character of the query switches the
// palette into a single-category mode instead of the default mixed view.
type PrefixModeId = "actions" | "projects" | "files" | "scripts" | "snippets";
export type PrefixMode = PrefixModeId | null;

export const PREFIX_MODES: Record<string, PrefixModeId> = {
  ">": "actions",
  "#": "projects",
  "/": "files",
  "!": "scripts",
  ";": "snippets",
};

const MODE_LABELS: Record<PrefixModeId, string> = {
  actions: "Actions",
  projects: "Projects",
  files: "Files",
  scripts: "Scripts",
  snippets: "Snippets",
};

// Discoverability legend shown in the palette footer — derived from
// PREFIX_MODES so the two can never drift apart.
export const PREFIX_HINTS: { prefix: string; mode: PrefixModeId; label: string }[] = Object.entries(
  PREFIX_MODES,
).map(([prefix, mode]) => ({ prefix, mode, label: MODE_LABELS[mode] }));
