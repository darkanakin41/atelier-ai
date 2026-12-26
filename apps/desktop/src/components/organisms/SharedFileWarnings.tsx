import { useEffect, useMemo, useRef } from "react";
import { SharedFileWarning } from "@/components/molecules/SharedFileWarning";
import { agentFolders, agentPairs, sharedFileId, withoutIgnored } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";

type Props = {
  workspaces: Workspace[];
  layouts: Record<string, WorkspaceLayout>;
  projectNameById: Map<string, string>;
  onCompare: (leftWorkspaceId: string, rightWorkspaceId: string, base: string) => void;
  /** The last line was dismissed, and the focus with it. */
  onLastDismissed: () => void;
};

/** One line for each pair of folders whose agents change the same lines. Files changed in separate parts are only marked in the review. */
export function SharedFileWarnings({ workspaces, layouts, projectNameById, onCompare, onLastDismissed }: Props) {
  const { byPair, ignored, dismissed, check, dismiss } = useSharedChanges();
  const pairs = useMemo(() => agentPairs(agentFolders(workspaces, layouts)), [workspaces, layouts]);
  const dismissButtons = useRef(new Map<string, HTMLButtonElement>());
  const pairKeys = pairs.map(({ folders }) => folders.key).join("\n");

  useEffect(() => {
    check(pairs.map(({ folders }) => folders));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairKeys, check]);

  const warnings = pairs.flatMap(({ left, right, folders: { key } }) => {
    const changes = byPair[key];
    if (!changes) return [];
    const files = withoutIgnored(changes.files, ignored[key]);
    const overlapping = files.filter((file) => file.overlaps).length;
    const isDismissed = dismissed[key] && files.every((file) => dismissed[key].includes(sharedFileId(file)));
    return overlapping === 0 || isDismissed ? [] : [{ left, right, key, base: changes.base, shared: files.length, overlapping }];
  });
  if (warnings.length === 0) return null;

  function dismissLine(index: number) {
    const next = warnings[index + 1] && dismissButtons.current.get(warnings[index + 1].key);
    if (next) next.focus();
    else onLastDismissed();
    dismiss(warnings[index].key);
  }

  return (
    <ul aria-label="Agents that change the same files" className="flex flex-col gap-2">
      {warnings.map(({ left, right, key, base, shared, overlapping }, index) => (
        <li key={key}>
          <SharedFileWarning
            leftName={left.name}
            rightName={right.name}
            projectName={projectNameById.get(left.projectId) ?? "this project"}
            shared={shared}
            overlapping={overlapping}
            onCompare={() => onCompare(left.workspaceIds[0], right.workspaceIds[0], base)}
            onDismiss={() => dismissLine(index)}
            dismissRef={(button) => {
              if (button) dismissButtons.current.set(key, button);
              else dismissButtons.current.delete(key);
            }}
          />
        </li>
      ))}
    </ul>
  );
}
