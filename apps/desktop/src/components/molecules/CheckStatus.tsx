import { CheckChip } from "@/components/molecules/CheckChip";
import { Button } from "@/components/ui/button";
import { sharedWithText } from "@/lib/finishedSessions";
import { describeCheckResult, isActive, type CheckView } from "@/lib/projectCheck";
import { fmtDuration } from "@/lib/sessionStats";
import { useKeepFocusWithin } from "@/lib/useKeepFocusWithin";

type Props = {
  view: CheckView;
  automatic: boolean;
  /** Tells the buttons of one agent from those of the next. */
  sessionName: string;
  sharedWith: string[];
  onRun: () => void;
  onStop: () => void;
  onSetUp: () => void;
  onSeeOutput: () => void;
};

function detailOf(view: CheckView, automatic: boolean): string | undefined {
  if (view.kind === "waiting") return view.after && `After ${view.after}`;
  if (view.kind === "running") return view.command;
  if (view.kind === "none") return automatic ? undefined : "Only when you ask";
  if (view.kind !== "result") return undefined;
  const { command, durationMs } = view.result;
  return durationMs > 0 ? `${command} · ${fmtDuration(durationMs)}` : command;
}

/** The check of one finished agent: where it stands, and the one thing to do next. */
export function CheckStatus({ view, automatic, sessionName, sharedWith, onRun, onStop, onSetUp, onSeeOutput }: Props) {
  const keepFocus = useKeepFocusWithin<HTMLDivElement>();
  const setUp = { label: "Set up", run: onSetUp };
  let action: { label: string; run: () => void } | null = null;
  if (view.kind === "unset") action = setUp;
  else if (view.kind === "none") action = { label: "Run check", run: onRun };
  else if (view.kind === "result") {
    const { next } = describeCheckResult(view.result, view.outOfDate, view.host);
    if (next === "setup") action = setUp;
    else if (next === "again") action = { label: "Run again", run: onRun };
    else if (next === "output") action = { label: "See output", run: onSeeOutput };
  } else if (isActive(view) && !(view.kind === "running" && view.stopping)) action = { label: "Stop", run: onStop };

  const isQuiet = action?.label === "Stop" || view.kind === "unset";
  const shared = view.kind === "unset" || view.kind === "none" ? undefined : sharedWithText(sharedWith);
  const detail = [detailOf(view, automatic), shared].filter(Boolean).join(", ");
  return (
    <div {...keepFocus} role="group" aria-label={`Check of ${sessionName}`} className="min-w-0 text-xs text-muted-foreground outline-none">
      <div className="flex flex-wrap items-center gap-1.5">
        {view.kind === "unset" ? <span>No check set</span> : (view.kind !== "none" || automatic) && <CheckChip view={view} />}
        {action && (
          // Keyed, so that a second Enter does not press the action that replaces this one.
          <Button key={action.label} size="xs" variant={isQuiet ? "ghost" : "outline"} onClick={action.run} aria-label={`${action.label} ${sessionName}`}>
            {action.label}
          </Button>
        )}
      </div>
      {detail && <span className="mt-0.5 block [overflow-wrap:anywhere]">{detail}</span>}
    </div>
  );
}
