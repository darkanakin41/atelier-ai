import type { ReactNode } from "react";
import { StatusDot, type StatusDotTone } from "@/components/atoms/StatusDot";
import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { SessionStatus } from "@/lib/sessionStatus";

export type AccountRowDot =
  | { status: Exclude<SessionStatus, "done"> }
  | { tone: StatusDotTone };

type Props = {
  label: string;
  dot: AccountRowDot;
  // A small caption shown above the identity content, e.g. "Currently logged in".
  caption?: string;
  // Secondary lines rendered top-to-bottom in decreasing emphasis (email, org, display name…).
  lines?: string[];
  // Shown instead of `lines` when there's nothing resolved yet (e.g. "Checking…", "Not linked yet").
  placeholder?: string;
  // When set, `placeholder` becomes a tooltip trigger revealing this detail on focus/hover.
  errorTooltip?: string;
  badge?: ReactNode;
  trailing?: ReactNode;
  footnote?: ReactNode;
};

const LINE_TONE = ["text-foreground", "text-muted-foreground", "text-subtle-foreground"];

/** Shared identity-row layout for both a machine's live connection status and
 * a saved login entry — the two are the same dot + label + subtext shape,
 * differing only in what drives the dot and what trails the row. */
export function AccountRow({ label, dot, caption, lines, placeholder, errorTooltip, badge, trailing, footnote }: Props) {
  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        {"tone" in dot ? <StatusDot tone={dot.tone} /> : <StatusDot status={dot.status} label={placeholder} />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
        <div className="flex items-center gap-1.5">
          <TruncatedText value={label} className="font-mono text-xs text-foreground" />
          {badge}
        </div>
        {caption && <span className="font-mono text-xs text-subtle-foreground">{caption}</span>}
        {lines && lines.length > 0 ? (
          lines.map((line, i) => (
            <TruncatedText key={i} value={line} className={cn("font-mono text-xs", LINE_TONE[Math.min(i, LINE_TONE.length - 1)])} />
          ))
        ) : errorTooltip ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <FocusableTooltipTarget className="w-fit truncate font-mono text-xs text-subtle-foreground">
                {placeholder}
              </FocusableTooltipTarget>
            </TooltipTrigger>
            <TooltipContent>{errorTooltip}</TooltipContent>
          </Tooltip>
        ) : placeholder ? (
          <span className="font-mono text-xs text-subtle-foreground">{placeholder}</span>
        ) : null}
        {footnote}
      </div>
      {trailing}
    </div>
  );
}
