import { useState } from "react";
import { CompareFileDialog } from "@/components/organisms/CompareFileDialog";
import type { SharedFileView } from "@/lib/sharedChanges";
import { useFolderDiff } from "@/lib/useFolderDiff";

type Props = {
  shared: SharedFileView;
  onClose: () => void;
  onRestoreFocus: () => void;
};

export function SharedFileDialog({ shared, onClose, onRestoreFocus }: Props) {
  const { path, otherPath, otherName, folder, otherFolder, pair, base, file } = shared;
  const [ownReload, setOwnReload] = useState(0);
  const [otherReload, setOtherReload] = useState(0);
  const own = useFolderDiff(folder, pair.host, ownReload, base);
  const other = useFolderDiff(otherFolder, pair.host, otherReload, base);

  // The warning covers the whole worktree, but a diff only the workspace folder.
  const isNotListed = other.status === "ready" && !other.files.untrackedError && !other.files.some((f) => f.path === otherPath);
  const verdict = [
    file.overlaps ? "Both change the same lines." : "They change separate parts of this file.",
    ...(isNotListed ? [`What ${otherName} changed is outside its workspace folder, or was undone since, so it is not shown here.`] : []),
  ].join(" ");

  return (
    <CompareFileDialog
      path={path}
      verdict={verdict}
      sinceSharedCommit
      sides={[
        { key: "own", title: "This workspace", hasWorkspace: true, diff: own, onRetry: () => setOwnReload((token) => token + 1) },
        { key: "other", title: otherName, path: otherPath, hasWorkspace: true, diff: other, onRetry: () => setOtherReload((token) => token + 1) },
      ]}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    />
  );
}
