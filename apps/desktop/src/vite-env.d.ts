/// <reference types="vite/client" />

declare module "virtual:changelog-recent" {
  import type { ChangelogEntry } from "@/lib/changelogParser";
  const entries: ChangelogEntry[];
  export default entries;
}
