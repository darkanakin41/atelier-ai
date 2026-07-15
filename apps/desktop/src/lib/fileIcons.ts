import {
  Atom,
  Braces,
  Coffee,
  Container,
  Database,
  File,
  FileCode,
  FileCog,
  FileJson,
  FileTerminal,
  FileText,
  FileType,
  Gem,
  Globe,
  type LucideIcon,
} from "lucide-react";
import { getFileExtension } from "@/lib/fileExtension";

type FileIcon = { Icon: LucideIcon; color: string };

const DEFAULT_ICON: FileIcon = { Icon: File, color: "var(--muted-foreground)" };

const EXT_ICON: Record<string, FileIcon> = {
  ts: { Icon: FileCode, color: "oklch(0.62 0.19 255)" },
  tsx: { Icon: Atom, color: "oklch(0.62 0.19 255)" },
  js: { Icon: FileCode, color: "oklch(0.85 0.17 95)" },
  jsx: { Icon: Atom, color: "oklch(0.85 0.17 95)" },
  mjs: { Icon: FileCode, color: "oklch(0.85 0.17 95)" },
  cjs: { Icon: FileCode, color: "oklch(0.85 0.17 95)" },

  rs: { Icon: FileCog, color: "oklch(0.6 0.03 45)" },

  py: { Icon: FileCode, color: "oklch(0.75 0.17 95)" },

  php: { Icon: FileCode, color: "oklch(0.58 0.21 300)" },
  phtml: { Icon: FileCode, color: "oklch(0.58 0.21 300)" },

  go: { Icon: FileCode, color: "oklch(0.75 0.15 220)" },

  rb: { Icon: Gem, color: "oklch(0.6 0.22 15)" },
  rake: { Icon: Gem, color: "oklch(0.6 0.22 15)" },

  java: { Icon: Coffee, color: "oklch(0.62 0.19 40)" },

  c: { Icon: FileCode, color: "oklch(0.6 0.1 250)" },
  h: { Icon: FileCode, color: "oklch(0.6 0.1 250)" },
  cpp: { Icon: FileCode, color: "oklch(0.6 0.16 280)" },
  cc: { Icon: FileCode, color: "oklch(0.6 0.16 280)" },
  cxx: { Icon: FileCode, color: "oklch(0.6 0.16 280)" },
  hpp: { Icon: FileCode, color: "oklch(0.6 0.16 280)" },

  cs: { Icon: FileCode, color: "oklch(0.58 0.2 305)" },

  swift: { Icon: FileCode, color: "oklch(0.7 0.19 40)" },

  kt: { Icon: FileCode, color: "oklch(0.65 0.18 300)" },
  kts: { Icon: FileCode, color: "oklch(0.65 0.18 300)" },

  sql: { Icon: Database, color: "oklch(0.7 0.13 200)" },

  sh: { Icon: FileTerminal, color: "oklch(0.75 0.03 140)" },
  bash: { Icon: FileTerminal, color: "oklch(0.75 0.03 140)" },
  zsh: { Icon: FileTerminal, color: "oklch(0.75 0.03 140)" },

  json: { Icon: FileJson, color: "oklch(0.75 0.17 95)" },
  jsonc: { Icon: FileJson, color: "oklch(0.75 0.17 95)" },

  yaml: { Icon: FileCog, color: "oklch(0.58 0.21 300)" },
  yml: { Icon: FileCog, color: "oklch(0.58 0.21 300)" },
  toml: { Icon: FileCog, color: "oklch(0.58 0.21 300)" },

  md: { Icon: FileText, color: "var(--foreground)" },
  mdx: { Icon: FileText, color: "var(--foreground)" },

  css: { Icon: Braces, color: "oklch(0.62 0.19 255)" },
  scss: { Icon: Braces, color: "oklch(0.65 0.2 350)" },

  html: { Icon: Globe, color: "oklch(0.62 0.2 40)" },
  htm: { Icon: Globe, color: "oklch(0.62 0.2 40)" },
  xml: { Icon: FileType, color: "oklch(0.75 0.15 220)" },
  svg: { Icon: FileType, color: "oklch(0.75 0.15 220)" },
};

const NAME_ICON: Record<string, FileIcon> = {
  dockerfile: { Icon: Container, color: "oklch(0.65 0.18 230)" },
};

export function getFileIcon(filename: string): FileIcon {
  const lower = filename.toLowerCase();
  if (NAME_ICON[lower]) return NAME_ICON[lower];

  const ext = getFileExtension(filename);
  return (ext && EXT_ICON[ext]) || DEFAULT_ICON;
}
