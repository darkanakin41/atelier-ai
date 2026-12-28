import { useState } from "react";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { CheckChip } from "@/components/molecules/CheckChip";
import { CheckOutput } from "@/components/molecules/CheckOutput";
import { Button } from "@/components/ui/button";
import { runCheckByHand } from "@/lib/checkRuns";
import { checkKey, checkPromptText, isVerdict, type CheckRequest } from "@/lib/projectCheck";
import { fmtDuration } from "@/lib/sessionStats";
import { formatRelativeTime } from "@/lib/time";
import { useCheckView } from "@/lib/useCheckView";
import { useKeepFocusWithin } from "@/lib/useKeepFocusWithin";
import { useNow } from "@/lib/useNow";
import { useProjectChecks } from "@/store/projectChecks";

type Props = {
  request: CheckRequest;
  onSetUp?: () => void;
  /** Without it, there is no agent to give a failure to. */
  onPutInPrompt?: (text: string) => void;
};

/** The check of one folder with its output, and what to do about it. */
export function ProjectCheckCard({ request, onSetUp, onPutInPrompt }: Props) {
  const view = useCheckView(request, request.command);
  const keepFocus = useKeepFocusWithin<HTMLDivElement>();
  // The result whose output the user opened or closed by hand.
  const [toggled, setToggled] = useState<{ finishedAt: number; open: boolean } | null>(null);
  // Keeps the age of the result right.
  useNow(30_000);

  const result = view.kind === "result" ? view.result : null;
  const isActive = view.kind === "running" || view.kind === "waiting";
  const isStopping = view.kind === "running" && view.stopping;
  const canSetUp = result?.result === "notStarted" && onSetUp;
  const hasFailed = !!result && isVerdict(result) && result.result !== "passed";
  const hasOutput = !!result && (isVerdict(result) || !!result.output);
  const isOpen = result && toggled?.finishedAt === result.finishedAt ? toggled.open : hasFailed || (result?.result === "notStarted" && !!result.output);

  const facts = result && [
    ...(result.durationMs > 0 ? [fmtDuration(result.durationMs)] : []),
    formatRelativeTime(result.finishedAt),
    ...(result.exitCode ? [`exit code ${result.exitCode}`] : []),
  ];
  return (
    <ConsoleCard as="section" aria-label="Check" className="shrink-0">
      <div {...keepFocus} className="flex flex-wrap items-center gap-2 px-3 py-2 outline-none">
        <CheckChip view={view} />
        <span className="min-w-0 font-mono text-xs text-foreground [overflow-wrap:anywhere]">{view.kind === "running" || view.kind === "waiting" ? view.command : request.command}</span>
        {facts && <span className="text-xs text-muted-foreground">{facts.join(", ")}</span>}
        {view.kind === "waiting" && view.after && <span className="text-xs text-muted-foreground">{`After ${view.after}`}</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {result && hasOutput && (
            <Button size="xs" variant="ghost" aria-expanded={isOpen} onClick={() => setToggled({ finishedAt: result.finishedAt, open: !isOpen })}>
              {isOpen ? "Hide output" : "Show output"}
            </Button>
          )}
          {canSetUp && (
            <Button size="xs" variant="outline" onClick={onSetUp}>
              Set up
            </Button>
          )}
          {isActive ? (
            <Button key="stop" size="xs" variant="ghost" disabled={isStopping} onClick={() => useProjectChecks.getState().stop(checkKey(request))}>
              Stop
            </Button>
          ) : (
            <Button key="run" size="xs" variant="outline" onClick={() => void runCheckByHand(request)}>
              {result ? "Run again" : "Run check"}
            </Button>
          )}
          {hasFailed && result.output !== undefined && onPutInPrompt && (
            <Button size="xs" onClick={() => onPutInPrompt(checkPromptText(result))}>
              Put in the agent&apos;s prompt
            </Button>
          )}
        </div>
      </div>
      {result && hasOutput && isOpen && (
        <div className="border-t border-border px-3 py-2">
          <CheckOutput key={result.finishedAt} result={result} />
        </div>
      )}
    </ConsoleCard>
  );
}
