import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { liveAgentWorkspaces, partnersOf, viewFrom, withoutIgnored, type SharedFileView } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { useWorkspaces } from "@/store/workspaces";

/** The files that `folder`, a root of this workspace, shares with other agents. Checked again each time `visible` turns true. */
export function useSharedFiles(workspaceId: string, folder: string, visible: boolean): SharedFileView[] {
  const live = useWorkspaces(useShallow((s) => liveAgentWorkspaces(s.workspaces, s.layouts)));
  const byPair = useSharedChanges((s) => s.byPair);
  const ignored = useSharedChanges((s) => s.ignored);
  const partners = useMemo(() => partnersOf(live, workspaceId, folder), [live, workspaceId, folder]);
  const pairKeys = partners.map(({ folders }) => folders.key).join("\n");

  useEffect(() => {
    if (visible) useSharedChanges.getState().check(partners.map(({ folders }) => folders));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, pairKeys]);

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
