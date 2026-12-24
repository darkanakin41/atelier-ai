import type { AriaRole, ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { cn } from "@/lib/utils";

export type InlineBannerTone = "danger" | "info" | "success" | "attention" | "neutral";

const TONE_CLASSES: Record<InlineBannerTone, string> = {
  danger: "border-destructive/40 bg-destructive/10",
  info: "border-sky/30 bg-sky/10",
  success: "border-pulse/40 bg-pulse/10",
  attention: "border-signal-amber/40 bg-signal-amber/10",
  neutral: "border-border/40 bg-muted/30",
};

type Props = {
  tone: InlineBannerTone;
  children: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
  role?: AriaRole;
  "aria-labelledby"?: string;
};

export function InlineBanner({
  tone,
  children,
  onDismiss,
  dismissLabel = "Dismiss",
  className,
  role,
  "aria-labelledby": ariaLabelledBy,
}: Props) {
  return (
    <div
      role={role}
      aria-labelledby={ariaLabelledBy}
      className={cn("flex shrink-0 items-center gap-2 border-b px-2 py-1", TONE_CLASSES[tone], className)}
    >
      {children}
      {onDismiss && (
        <IconButton icon={X} label={dismissLabel} size="sm" onClick={onDismiss} className="-my-1" />
      )}
    </div>
  );
}
