import { useMemo } from "react";
import { agentFolders, partnersOf, viewFrom, withoutIgnored, type AgentFolder, type SharedFileView } from "@/lib/sharedChanges";
import { useCheckPairs } from "@/lib/useCheckPairs";
import { useSharedChanges } from "@/store/sharedChanges";
import { useWorkspaces } from "@/store/workspaces";

/** The files that `folder`, a root of this workspace, shares with other agents. Checked again each time `visible` turns true. */
export function useSharedFiles(workspaceId: string, folder: string, visible: boolean): SharedFileView[] {
  // Text, so that a status or a `cd` in a pane renders nothing.
  const agents = useWorkspaces((s) => JSON.stringify(agentFolders(s.workspaces, s.layouts)));
  const byPair = useSharedChanges((s) => s.byPair);
  const ignored = useSharedChanges((s) => s.ignored);
  const partners = useMemo(() => partnersOf(JSON.parse(agents) as AgentFolder[], workspaceId, folder), [agents, workspaceId, folder]);
  useCheckPairs(partners.map(({ folders }) => folders), visible);

  return useMemo(
    () =>
      partners.flatMap(({ other, folders }) => {
        const changes = byPair[folders.key];
        if (!changes) return [];
        return withoutIgnored(changes.files, ignored[folders.key]).map((file) =>
          viewFrom(folder, folders, changes, file, other.name),
        );
      }),
    [partners, byPair, ignored, folder],
  );
}
