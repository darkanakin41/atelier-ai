import { Bug } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import { IconButton } from "@/components/atoms/IconButton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { MODEL_ALIASES, MODEL_ALIAS_LABELS } from "@/lib/agents";
import { lastPermissionModeOverride } from "@/lib/permissionMode";
import { GitRepoBadge } from "@/components/molecules/GitRepoBadge";
import { UsageWarningBadge } from "@/components/molecules/UsageWarningBadge";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";
import type { UsageIndicator } from "@/lib/useUsageWarning";

type Props = {
  projectName: string;
  model?: string;
  /** Branch/dirty-count for the pane's folder — omitted (undefined, still
   * loading, or null, no repo there) hides the badge entirely rather than
   * showing a placeholder. */
  gitInfo?: GitRepoInfo | null;
  /** The account's Claude quota (5h/7d window) or the peak-day heuristic
   * fallback — same indicator the app's global usage badge already shows,
   * reused here rather than re-deriving it. Omitted hides the badge. */
  usage?: UsageIndicator;
  /** The pane's raw launch.extraArgs — buildChatCommand appends them after its
   * own `--permission-mode plan` default, and the last occurrence of a repeated
   * flag wins, so an override in here is the mode actually in effect. */
  extraArgs?: string;
  /** Present iff the model is live-switchable for this pane (chat mode: every
   * turn is a fresh `claude -p` spawn, so a new model takes effect on the very
   * next send — no relaunch needed, unlike the terminal's long-lived process).
   * Omitted renders the model as plain text instead of a dropdown. */
  onModelChange?: (model: string | undefined) => void;
  /** Present iff the STANDING permission mode is live-switchable — same
   * one-shot-per-turn reasoning as onModelChange. Always emits an explicit
   * mode string, never `undefined` — a "clear override, defer to whatever's
   * configured" state would let "Plan" fail to actually force plan mode if
   * the pane's own configured Extra arguments already pin something laxer
   * (a real bug found live 2026-09-09: selecting Plan silently did nothing
   * in that case). Includes "Bypass permissions" — a real, unconstrained
   * `--permission-mode bypassPermissions`, opt-in and never the default; see
   * agents.ts's buildChatCommand for the risk this carries (an unconstrained
   * resumed conversation could execute an injected instruction with zero
   * review) before choosing it. */
  onModeChange?: (mode: string) => void;
  /** Whether the pane's debug console (a visible OS window tailing claude's
   * own `--debug-file` log for the turn, see chat_debug_log.rs's
   * maybe_create_debug_log/spawn_debug_console) is on for the next turn.
   * Never shown unless this prop is passed, and off by
   * default even then — a deliberate opt-in, not a default. Windows-only end
   * to end (chat_debug_log.rs's maybe_create_debug_log/spawn_debug_console
   * are both no-ops elsewhere) — not platform-gated here in the frontend
   * since this app's chat-mode agent hosting is already Windows-only in
   * practice (see CLAUDE.md); toggling it on another OS just produces no
   * visible window, which is the same "off" a user would get by not
   * touching it. */
  debugConsole?: boolean;
  onDebugConsoleChange?: (value: boolean) => void;
};

// "Pane default" (not "Default"): selecting it sets no override, which
// resolves back to whatever session.launchOptions.model already is — for a
// pane with a configured model that's a real, specific model, not "none".
const MODEL_DEFAULT = "__default__";
// A configured model that isn't one of the three known aliases (a full model
// id, e.g. "claude-sonnet-4-8") still needs to be shown truthfully rather
// than mislabeled as "Pane default" — regression found live 2026-09-09.
const MODEL_CUSTOM = "__custom__";

const MODE_PLAN = "plan";
const MODE_ACCEPT_EDITS = "acceptEdits";
// Real, unconstrained — deliberately not the default, and only reachable by
// an explicit choice here (never auto-selected). See buildChatCommand's own
// doc comment for the risk: an escalated turn is a fresh, unconstrained
// invocation on a RESUMED conversation, so an instruction injected earlier
// (a file read, a fetched page) could execute with zero review.
const MODE_BYPASS = "bypassPermissions";
// A mode reached some other way (typed directly into Extra arguments, e.g. a
// future CLI mode this list doesn't know yet) is shown verbatim rather than
// silently relabeled — same reasoning as MODEL_CUSTOM.
const MODE_CUSTOM = "__custom__";

function effectivePermissionMode(extraArgs?: string): string {
  return lastPermissionModeOverride(extraArgs) ?? MODE_PLAN;
}

// Project name, branch (GitRepoBadge, reused from ProjectScreen), model,
// permission mode, and account quota (UsageWarningBadge, reused from the
// app's own global usage badge) — everything the chat-session-mode mockup
// showed except per-conversation context-window usage and MR/Artifacts
// pills. Left out rather than faked with placeholder data: context usage
// isn't tracked anywhere in the app yet (not even for Terminal), and MR/
// Artifacts need a GitLab lookup this feature doesn't have.
//
// The permission-mode control reflects the pane's standing mode: plan by
// default (buildChatCommand's safety default), or whatever a
// launch.extraArgs `--permission-mode` override sets, since those args are
// appended last and last-flag-wins.
//
// Known limitation: a single "Approve & run" turn runs escalated
// (--permission-mode acceptEdits) and this control does not reflect it while
// that one turn is in flight — escalation is one-shot per turn and
// useChatSession doesn't expose it as state.
export function ChatStatusStrip({
  projectName,
  model,
  extraArgs,
  onModelChange,
  onModeChange,
  gitInfo,
  usage,
  debugConsole = false,
  onDebugConsoleChange,
}: Props) {
  const isAlias = !!model && (MODEL_ALIASES as readonly string[]).includes(model);
  const isCustom = !!model && !isAlias;
  const mode = effectivePermissionMode(extraArgs);
  const isModeCustom = mode !== MODE_PLAN && mode !== MODE_ACCEPT_EDITS && mode !== MODE_BYPASS;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/10 px-3 py-1 font-mono text-micro text-subtle-foreground">
      <span className="truncate text-foreground">{projectName}</span>
      {gitInfo?.isRepo && (
        <>
          <span className="text-faint-foreground">·</span>
          <GitRepoBadge info={gitInfo} />
        </>
      )}
      <span className="text-faint-foreground">·</span>
      {onModelChange ? (
        <Select
          value={isCustom ? MODEL_CUSTOM : isAlias ? (model as string) : MODEL_DEFAULT}
          onValueChange={(v) => onModelChange(v === MODEL_DEFAULT ? undefined : v === MODEL_CUSTOM ? model : v)}
        >
          <SelectTrigger
            size="sm"
            aria-label="Model"
            className="h-5 w-auto gap-1 border-none bg-transparent px-1 py-0 font-mono text-micro text-subtle-foreground shadow-none hover:text-foreground"
          >
            <SelectValue placeholder="model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={MODEL_DEFAULT}>Pane default</SelectItem>
            {MODEL_ALIASES.map((alias) => (
              <SelectItem key={alias} value={alias}>
                {MODEL_ALIAS_LABELS[alias]}
              </SelectItem>
            ))}
            {isCustom && <SelectItem value={MODEL_CUSTOM}>{model}</SelectItem>}
          </SelectContent>
        </Select>
      ) : (
        model && <span className="truncate">{model}</span>
      )}
      <span className="text-faint-foreground">·</span>
      {onModeChange ? (
        <Select
          value={isModeCustom ? MODE_CUSTOM : mode}
          // Always an explicit mode, including Plan — see the onModeChange
          // prop's own doc comment for why "clear to undefined" is wrong here.
          onValueChange={(v) => onModeChange(v === MODE_CUSTOM ? mode : v)}
        >
          <SelectTrigger
            size="sm"
            aria-label="Permission mode"
            className={cn(
              "h-5 w-auto gap-1 border-none bg-transparent px-1 py-0 font-mono text-micro shadow-none hover:text-foreground",
              mode === MODE_BYPASS ? "text-signal-amber hover:text-signal-amber" : "text-subtle-foreground",
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={MODE_PLAN}>Plan</SelectItem>
            <SelectItem value={MODE_ACCEPT_EDITS}>Accept edits</SelectItem>
            <SelectItem value={MODE_BYPASS} className="text-signal-amber">
              Bypass permissions
            </SelectItem>
            {isModeCustom && <SelectItem value={MODE_CUSTOM}>{mode}</SelectItem>}
          </SelectContent>
        </Select>
      ) : (
        <Chip tone="neutral" variant="outline" size="2xs">
          {mode} mode
        </Chip>
      )}
      {onDebugConsoleChange && (
        <IconButton
          icon={Bug}
          label="Debug console"
          size="sm"
          pressed={debugConsole}
          onClick={() => onDebugConsoleChange(!debugConsole)}
        />
      )}
      {usage && (
        <span className="ml-auto">
          <UsageWarningBadge indicator={usage} />
        </span>
      )}
    </div>
  );
}
