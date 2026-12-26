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
  const { path, otherPath, otherName, folder, otherFolder, pair, file } = shared;
  const [ownReload, setOwnReload] = useState(0);
  const [otherReload, setOtherReload] = useState(0);
  const own = useFolderDiff(folder, pair.host, ownReload);
  const other = useFolderDiff(otherFolder, pair.host, otherReload);

  // The warning counts from where the two branches split, but these diffs only from the last commit.
  const isNotListed = other.status === "ready" && !other.files.untrackedError && !other.files.some((f) => f.path === otherPath);
  const verdict = [
    file.overlaps ? "Both change the same lines." : "They change separate parts of this file.",
    ...(isNotListed ? [`What ${otherName} changed is already committed, or is outside its workspace folder, so it is not shown here.`] : []),
  ].join(" ");

  return (
    <CompareFileDialog
      path={path}
      verdict={verdict}
      sides={[
        { key: "own", title: "This workspace", hasWorkspace: true, diff: own, onRetry: () => setOwnReload((token) => token + 1) },
        { key: "other", title: otherName, path: otherPath, hasWorkspace: true, diff: other, onRetry: () => setOtherReload((token) => token + 1) },
      ]}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    />
  );
}
