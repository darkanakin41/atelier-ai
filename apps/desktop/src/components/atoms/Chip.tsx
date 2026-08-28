import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type ChipTone = "neutral" | "muted" | "success" | "warning" | "danger" | "info" | "custom";
export type ChipVariant = "outline" | "filled" | "ghost" | "text";
export type ChipShape = "pill" | "square";
export type ChipSize = "2xs" | "xs" | "sm" | "md";

// 2xs/xs/sm were 8/8.5/9px — indistinguishable sub-pixel steps that the type
// scale deliberately collapses into one bucket. md was 10px, clearly larger;
// bumping it to the next scale step keeps it visually distinct instead of
// silently collapsing onto the other three.
const SIZE_CLASSES: Record<ChipSize, string> = {
  "2xs": "text-micro",
  xs: "text-micro",
  sm: "text-micro",
  md: "text-xs",
};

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

type ChipProps = ComponentProps<"span"> & {
  tone?: ChipTone;
  variant?: ChipVariant;
  shape?: ChipShape;
  size?: ChipSize;
};

export function Chip({
  tone = "neutral",
  variant = "outline",
  shape = "pill",
  size = "2xs",
  className,
  ...props
}: ChipProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex shrink-0 items-center",
        shape === "square"
          ? cn("size-[15px] justify-center rounded-sm", variant === "outline" && "border")
          : cn("rounded-full", VARIANT_PADDING[variant]),
        SIZE_CLASSES[size],
        TONE_TEXT[tone],
        variant === "outline" && TONE_BORDER[tone],
        variant === "filled" && TONE_FILL[tone],
        className,
      )}
      {...props}
    />
  );
}
