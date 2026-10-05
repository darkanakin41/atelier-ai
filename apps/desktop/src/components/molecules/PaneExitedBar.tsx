import { InlineBanner } from "@/components/molecules/InlineBanner";

type Props = {
  exitCode?: number;
  onRestart: () => void;
  onClose: () => void;
};

const ACTION_CLASSES =
  "shrink-0 rounded-md border border-border/40 px-1.5 py-px font-mono text-micro font-medium transition-colors hover:bg-surface-1";

export function PaneExitedBar({ exitCode, onRestart, onClose }: Props) {
  const failed = exitCode !== undefined && exitCode !== 0;
  return (
    <InlineBanner tone={failed ? "danger" : "neutral"}>
      <span role="status" className="flex-1 truncate font-mono text-micro text-foreground">
        {exitCode === undefined ? "Process exited (code unknown)" : `Process exited (code ${exitCode})`}
      </span>
      <button type="button" onClick={(e) => { e.stopPropagation(); onRestart(); }} className={ACTION_CLASSES}>
        Restart
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); onClose(); }} className={ACTION_CLASSES}>
        Close
      </button>
    </InlineBanner>
  );
}
