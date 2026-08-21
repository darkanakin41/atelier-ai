import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import tauriTransport from "@/lib/SessionManager";
import { computeApprovalKeystrokes } from "@/lib/permissionKeystrokes";

type Props = {
  ptyId: string;
  toolName?: string;
  toolTarget?: string;
  /** Reads the pane's currently visible screen text — used at click-time
   * (not render-time) so the decision reflects whatever's on screen the
   * moment the human acts. */
  getScreen: () => string;
  /** Called once real keystrokes were actually sent — the parent dismisses
   * the bar immediately rather than waiting for the terminal to re-render and
   * get reclassified, which can lag or (if Claude's hooks never fire a
   * transition for this specific resolution) never happen at all. */
  onResolved?: () => void;
};

// Long paths/commands are shown as their basename/tail rather than the full
// string, matching the dossier's "Write SessionPane.tsx" example.
function shortTarget(target: string): string {
  const parts = target.split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last || target;
}

export function PermissionGate({ ptyId, toolName, toolTarget, getScreen, onResolved }: Props) {
  const send = (action: "approve" | "deny") => {
    const screen = getScreen();
    const keys = computeApprovalKeystrokes(screen, action);
    if (!keys) {
      // Ambiguous prompt shape — don't guess, see permissionKeystrokes.ts. Logged
      // (not silent) so a real-world prompt shape we don't yet recognize is
      // diagnosable instead of just "the button did nothing."
      console.warn("[PermissionGate] couldn't compute keystrokes for the current screen", { action, screen });
      toast.error("Couldn't read this prompt — approve/deny it directly in the terminal.");
      return;
    }
    tauriTransport.write(ptyId, keys);
    onResolved?.();
  };

  return (
    <InlineBanner
      tone="attention"
      className="pointer-events-auto absolute inset-x-0 top-7 z-20 bg-[color-mix(in_srgb,var(--signal-amber)_14%,var(--background))] py-1.5 font-mono text-[10px]"
    >
      <span
        className="inline-block size-1.5 shrink-0 rounded-full pulse-running"
        style={{ backgroundColor: "var(--signal-amber)", boxShadow: "0 0 4px var(--signal-amber-glow)" }}
      />
      <span className="tracking-widest uppercase text-signal-amber shrink-0">
        Needs you{toolName ? ` — ${toolName}` : ""}
      </span>
      {toolTarget && (
        <span className="min-w-0 flex-1 truncate text-muted-foreground normal-case tracking-normal">
          {shortTarget(toolTarget)}
        </span>
      )}
      <div className="ml-auto flex shrink-0 gap-1">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); send("deny"); }}
          className="rounded border border-border/40 px-2 py-0.5 text-[9px] font-medium tracking-wide text-muted-foreground transition-colors hover:bg-surface-1 hover:text-foreground"
        >
          Deny
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); send("approve"); }}
          className={cn(
            "rounded border border-signal-amber bg-signal-amber/10 px-2 py-0.5 text-[9px] font-semibold tracking-wide text-signal-amber transition-colors hover:bg-signal-amber/20",
          )}
        >
          Approve
        </button>
      </div>
    </InlineBanner>
  );
}
