import { useCallback, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Kbd } from "@/components/atoms/Kbd";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { FinishStep } from "@/components/molecules/FinishStep";
import { PageFrame } from "@/components/molecules/PageFrame";
import { PageHeader } from "@/components/molecules/PageHeader";
import { PushButton } from "@/components/molecules/PushButton";
import { BranchBasePicker } from "@/components/organisms/BranchBasePicker";
import { CleanUpDialog } from "@/components/organisms/CleanUpDialog";
import { Button } from "@/components/ui/button";
import { basename } from "@/lib/basename";
import { parseError } from "@/lib/error";
import {
  cleanUpOffer,
  describeCleanUp,
  finishSteps,
  worktreeNames,
  type CleanUpPart,
  type FinishStepView,
} from "@/lib/finishWorktree";
import { pushOfferedBranch, runGitSyncAction } from "@/lib/gitSyncAction";
import { machineLabel } from "@/lib/liveSessions";
import { buildPullRequestUrl } from "@/lib/pullRequestUrl";
import { useCleanUp } from "@/lib/useCleanUp";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { useFinishState } from "@/lib/useFinishState";
import { useLiveLayouts } from "@/lib/useLiveLayouts";
import { hasBusyAgent, panesInWorktree } from "@/lib/worktreeWorkspaces";
import { useAnnouncer } from "@/store/announcer";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  folder: string;
  remoteHost?: string;
  onClose: () => void;
  /** Opens the review of the folder, where the commit form is. */
  onOpenReview: () => void;
  /** Called once nothing is left to do. */
  onFinished: () => void;
};

export function FinishWorktreeView({ folder, remoteHost, onClose, onOpenReview, onFinished }: Props) {
  const { state, error, reading, reload } = useFinishState(folder, remoteHost);
  const [pushing, setPushing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useLiveLayouts();
  const announce = useAnnouncer((s) => s.announce);

  const place = useMemo(() => ({ names: state ? worktreeNames(state, folder) : [folder], remoteHost }), [state, folder, remoteHost]);
  const { progress, running, error: cleanUpError, start, retry } = useCleanUp(place);

  const leave = useCallback(() => {
    if (!running) onClose();
  }, [running, onClose]);
  useEscapeToClose(leave);

  const branch = state?.branch ?? null;
  const machine = machineLabel(remoteHost);
  const agentsBusy = hasBusyAgent(place, workspaces, layouts);
  const pageUrl =
    state?.branch && state.remote && state.base?.remoteUrl
      ? buildPullRequestUrl({ headUrl: state.remote.url, branch: state.branch, baseUrl: state.base.remoteUrl, base: state.base.branch })
      : null;
  const steps = state && state.blocker !== "mainWorktree" ? finishSteps(state, { agentsBusy, hasPage: pageUrl !== null }) : [];
  const current = steps.find((step) => !step.done)?.id;
  const offer = state ? cleanUpOffer(state, agentsBusy).offer : null;
  const busy = reading !== null || running || pushing;

  const handlePush = async () => {
    setPushing(true);
    const pushed = await runGitSyncAction(basename(folder), () => pushOfferedBranch(folder, remoteHost, branch), async () => {
      await reload();
    });
    setPushing(false);
    if (pushed) toast.success("Pushed", { description: basename(folder) });
  };

  const handleCheck = async () => {
    const checked = await reload(true);
    const step = checked && finishSteps(checked, { agentsBusy, hasPage: pageUrl !== null }).find(({ id }) => id === "merge");
    if (step) announce(`${step.title}. ${step.detail}`);
  };

  // Read again, so that the confirmation lists what is there now. Deleting branches
  // also depends on what the remote has, so that needs a fetch.
  const askToCleanUp = async () => {
    const latest = await reload(offer === "all");
    if (!latest) return;
    if (cleanUpOffer(latest, agentsBusy).offer === offer) {
      setConfirming(true);
      return;
    }
    const step = finishSteps(latest, { agentsBusy, hasPage: pageUrl !== null }).find(({ done }) => !done);
    if (step) announce(`${step.title}. ${step.detail}`);
  };

  const report = async (outcome: ReturnType<typeof retry>) => {
    const result = await outcome;
    if (!result || result.done.length === 0) {
      if (!progress) void reload();
      return;
    }
    if (result.left.length > 0) return;
    const { branch: name, commit } = result.plan;
    const kept = result.done.includes("localBranch") && commit ? ` The last commit was ${commit.slice(0, 10)}.` : "";
    toast.success(`Cleaned up ${name ?? basename(folder)}`, { description: `${describeCleanUp(result.done, [])}${kept}` });
    onFinished();
  };

  const handleConfirm = (parts: CleanUpPart[]) => {
    setConfirming(false);
    if (state) void report(start(state, parts));
  };

  const actionsOf = (step: FinishStepView) => {
    if (!state) return null;
    switch (step.id) {
      case "commit":
        return step.done ? null : (
          <Button type="button" size="sm" onClick={onOpenReview}>
            Open the review to commit
          </Button>
        );
      case "push":
        return step.done ? null : <PushButton label="Push" pushing={pushing} onPush={() => void handlePush()} />;
      case "merge":
        return (
          <>
            {!step.done && pageUrl && (
              <ButtonWithReason
                type="button"
                size="sm"
                disabled={!state.remote?.commit}
                disabledReason="Push the branch first."
                onClick={() => openUrl(pageUrl).catch((e) => toast.error(parseError(e)))}
              >
                Open pull request page
              </ButtonWithReason>
            )}
            {!step.done && state.base && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleCheck()}>
                {reading === "fetch" ? "Checking…" : "Check if merged"}
              </Button>
            )}
            <BranchBasePicker
              folder={folder}
              remoteHost={remoteHost}
              current={{ branch, base: state.base?.name ?? null, commit: null, commits: state.commits }}
              onChosen={() => void reload()}
            />
          </>
        );
      case "cleanUp":
        return (
          offer && (
            <Button type="button" variant={offer === "all" ? "destructive" : "outline"} size="sm" disabled={busy} onClick={() => void askToCleanUp()}>
              {running ? "Cleaning up…" : offer !== "all" ? "Remove folder, keep branch" : reading === "fetch" ? "Checking…" : "Clean up…"}
            </Button>
          )
        );
    }
  };

  return (
    <PageFrame>
      <PageHeader
        title={`Finish ${branch ?? basename(folder)}`}
        meta={
          <span className="font-mono break-all">
            {state?.root ?? folder}, on {machine}
          </span>
        }
        actions={
          <Button type="button" variant="outline" size="sm" disabled={running} onClick={leave}>
            Back to panes <Kbd>Esc</Kbd>
          </Button>
        }
      />
      <div className="mt-6 max-w-3xl">
        {progress ? (
          <section role="status" className="flex flex-col items-start gap-2 rounded-lg border border-border bg-card px-4 py-4">
            <h2 className="text-sm font-semibold">Clean up</h2>
            <p className="text-sm">{describeCleanUp(progress.done, progress.left)}</p>
            {(cleanUpError ?? progress.message) && (
              <p className="text-sm break-words text-destructive">{cleanUpError ?? progress.message}</p>
            )}
            {progress.left.length > 0 && (
              <Button type="button" variant="outline" size="sm" disabled={running} onClick={() => void report(retry())}>
                {running ? "Trying again…" : "Try again"}
              </Button>
            )}
          </section>
        ) : !state ? (
          <AsyncStatusIndicator status={reading ? "loading" : "error"} error={error} onRetry={() => void reload()} subject="this worktree" />
        ) : state.blocker === "mainWorktree" ? (
          <p className="text-sm text-muted-foreground">
            This is the main folder of the repository. Only the folder of a linked worktree can be finished.
          </p>
        ) : (
          <ol aria-busy={busy} className="overflow-hidden rounded-lg border border-border bg-card">
            {steps.map((step, index) => (
              <FinishStep key={step.id} step={step} number={index + 1} current={step.id === current}>
                {actionsOf(step)}
              </FinishStep>
            ))}
          </ol>
        )}
        {cleanUpError && !progress && (
          <p role="alert" className="mt-3 text-sm break-words text-destructive">
            {cleanUpError}
          </p>
        )}
      </div>
      {confirming && state && offer && (
        <CleanUpDialog
          state={state}
          offersBranches={offer === "all"}
          machine={machine}
          paneCount={panesInWorktree(place, workspaces, layouts).length}
          onConfirm={handleConfirm}
          onClose={() => setConfirming(false)}
        />
      )}
    </PageFrame>
  );
}
