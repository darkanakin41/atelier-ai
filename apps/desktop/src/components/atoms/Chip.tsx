import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type ChipTone = "neutral" | "muted" | "success" | "warning" | "danger" | "info" | "custom";
export type ChipVariant = "outline" | "filled" | "ghost" | "text";
export type ChipShape = "pill" | "square";
const TONE_TEXT: Record<ChipTone, string> = {
  neutral: "text-muted-foreground",
  muted: "text-subtle-foreground",
  success: "text-pulse",
  warning: "text-signal-amber",
  danger: "text-destructive",
  info: "text-sky",
  custom: "",
};

const TONE_BORDER: Record<ChipTone, string> = {
  neutral: "border-border",
  muted: "border-faint-foreground",
  success: "border-pulse/30",
  warning: "border-signal-amber/30",
  danger: "border-destructive/30",
  info: "border-sky/30",
  custom: "",
};

const TONE_FILL: Partial<Record<ChipTone, string>> = {
  warning: "bg-signal-amber-glow font-semibold",
  danger: "bg-destructive/15 font-semibold",
};

const VARIANT_PADDING: Record<ChipVariant, string> = {
  outline: "border px-1.5 py-0.5",
  filled: "px-1",
  ghost: "px-1",
  text: "",
};

// Non-text chips are visual targets in dense toolbars, so every boxed variant
// clears the 24px minimum; the inline `text` variant stays inside its sentence.
const VARIANT_TARGET: Record<ChipVariant, string> = {
  outline: "min-h-6",
  filled: "min-h-6",
  ghost: "min-h-6",
  text: "",
};

type ChipProps = ComponentProps<"span"> & {
  tone?: ChipTone;
  variant?: ChipVariant;
  shape?: ChipShape;
};

export function Chip({
  tone = "neutral",
  variant = "outline",
  shape = "pill",
  className,
  ...props
}: ChipProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap text-xs",
        shape === "square"
          ? cn("size-6 justify-center rounded-sm", variant === "outline" && "border")
          : cn("rounded-full", VARIANT_PADDING[variant], VARIANT_TARGET[variant]),
        TONE_TEXT[tone],
        variant === "outline" && TONE_BORDER[tone],
        variant === "filled" && TONE_FILL[tone],
        className,
      )}
      {...props}
    />
  );
}
