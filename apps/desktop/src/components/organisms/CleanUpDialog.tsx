import { useState } from "react";
import { IgnoredFilesWarning } from "@/components/molecules/IgnoredFilesWarning";
import { SyncReviewItem } from "@/components/molecules/SyncReviewItem";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import type { CleanUpPart, FinishState } from "@/lib/finishWorktree";
import { plural } from "@/lib/machineList";

type Props = {
  state: FinishState;
  /** The base has every change, so the branches can go too. */
  offersBranches: boolean;
  machine: string;
  paneCount: number;
  onConfirm: (parts: CleanUpPart[]) => void;
  onClose: () => void;
};

/** Mounted for one confirmation, so that every choice starts from its default. */
export function CleanUpDialog({ state, offersBranches, machine, paneCount, onConfirm, onClose }: Props) {
  const [folder, setFolder] = useState(true);
  const [localBranch, setLocalBranch] = useState(true);
  const [remoteBranch, setRemoteBranch] = useState(false);
  const { branch, remote, commits } = state;
  const base = state.base?.branch;
  const removesFolder = folder || !offersBranches;
  const parts: CleanUpPart[] = offersBranches
    ? [
        ...(folder ? (["folder"] as const) : []),
        ...(folder && localBranch ? (["localBranch"] as const) : []),
        ...(remoteBranch ? (["remoteBranch"] as const) : []),
      ]
    : ["folder"];

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle className="leading-snug break-words">
            {offersBranches ? `Clean up ${branch}?` : `Remove the folder${branch ? ` of ${branch}` : ""}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {offersBranches
              ? `${base} has every change from this branch.`
              : branch
                ? `The branch ${branch} and its commits stay.`
                : "Its commits stay: other branches have them."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex min-w-0 flex-col gap-2">
          {offersBranches ? (
            <>
              <SyncReviewItem title="Remove the folder" detail={`${state.root}, on ${machine}`} checked={folder} onCheckedChange={setFolder} />
              <SyncReviewItem
                title="Delete the local branch"
                detail={
                  folder
                    ? `${branch}, ${commits > 0 ? `${plural(commits, "commit")}, all in ${base}` : `every commit is in ${base}`}`
                    : "The folder uses it, so it stays with the folder."
                }
                checked={folder && localBranch}
                disabled={!folder}
                onCheckedChange={setLocalBranch}
              />
              {remote?.commit && (
                <SyncReviewItem
                  title="Delete the branch on origin"
                  detail={
                    remote.deletable
                      ? `origin/${branch}. Other people may use it, so this starts unticked.`
                      : `origin/${branch} has commits that this folder does not have.`
                  }
                  checked={remoteBranch}
                  disabled={!remote.deletable}
                  onCheckedChange={setRemoteBranch}
                />
              )}
            </>
          ) : (
            <p className="font-mono text-xs break-all text-muted-foreground">
              {state.root}, on {machine}
            </p>
          )}
          {removesFolder && <IgnoredFilesWarning ignored={state.ignored} />}
          {removesFolder && paneCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {paneCount === 1
                ? "1 pane is open here. It closes, and cannot be reopened."
                : `${paneCount} panes are open here. They close, and cannot be reopened.`}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            disabled={parts.length === 0}
            onClick={() => onConfirm(parts)}
          >
            {offersBranches ? "Clean up" : "Remove folder"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
