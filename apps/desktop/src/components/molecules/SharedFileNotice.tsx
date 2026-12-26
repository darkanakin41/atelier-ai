import type { MouseEvent } from "react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { Button } from "@/components/ui/button";
import type { SharedFileView } from "@/lib/sharedChanges";

type Props = {
  shared: SharedFileView;
  onShowChanges: (event: MouseEvent<HTMLButtonElement>) => void;
  onIgnore: () => void;
};

export function SharedFileNotice({ shared, onShowChanges, onIgnore }: Props) {
  const { otherName, otherBranch, otherPath, path } = shared;
  const { overlaps } = shared.file;
  return (
    <InlineBanner tone={overlaps ? "attention" : "neutral"} className="flex-wrap gap-x-3 px-3 py-2">
      {overlaps && (
        <span aria-hidden="true" className="flex">
          <StatusDot status="blocked" />
        </span>
      )}
      <div className="min-w-0 flex-1 basis-56 break-words text-xs text-muted-foreground">
        <p className={overlaps ? "font-semibold text-foreground" : undefined}>
          {overlaps ? `${otherName} is changing this file too` : `${otherName} changes another part of this file.`}
        </p>
        <p>
          {otherBranch ? `On ${otherBranch}, in another worktree.` : "In another worktree."}
          {otherPath !== path && ` There, the file is ${otherPath}.`}
          {overlaps && " Both change the same lines, so expect a conflict when you merge."}
        </p>
      </div>
      <Button size="xs" variant="outline" onClick={onShowChanges} aria-label={`See its changes, ${otherName}`}>
        See its changes
      </Button>
      <Button size="xs" variant="ghost" onClick={onIgnore} aria-label={`Ignore this file, shared with ${otherName}`}>
        Ignore this file
      </Button>
    </InlineBanner>
  );
}
