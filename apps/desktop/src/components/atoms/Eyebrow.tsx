import { cn } from "@/lib/utils";
import type { ComponentPropsWithoutRef, ElementType } from "react";

type Tone = "field" | "section" | "console";

type Props<T extends ElementType> = {
  as?: T;
  size?: "sm" | "md";
  tone?: Tone;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "size" | "tone">;

const SIZE_CLASS: Record<"sm" | "md", string> = {
  sm: "text-[9px] tracking-[0.15em]",
  md: "text-[10px] tracking-[0.12em]",
};

// Mirrors the two color roles the deleted fieldLabelClass/sectionLabelClass
// constants used to encode by name, plus the console header's own recipe —
// so call sites that just need "a field label" or "a section label" don't
// have to retype the color utility every time.
const TONE_CLASS: Record<Tone, string> = {
  field: "text-muted-foreground",
  section: "text-subtle-foreground",
  console: "font-medium text-muted-foreground",
};

export function Eyebrow<T extends ElementType = "span">({
  as,
  size = "sm",
  tone,
  className,
  ...props
}: Props<T>) {
  const Tag = (as ?? "span") as ElementType;
  return (
    <Tag
      className={cn("font-mono uppercase", SIZE_CLASS[size], tone && TONE_CLASS[tone], className)}
      {...props}
    />
  );
}
