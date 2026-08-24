import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

type Props = {
  value: string;
} & Omit<ComponentPropsWithoutRef<"span">, "title" | "children">;

/** A `truncate`d span that keeps the full value recoverable via `title`
 * (WCAG 1.4.13) — since the CSS ellipsis alone hides it from hover, focus,
 * and selection alike. */
export function TruncatedText({ value, className, ...props }: Props) {
  return (
    <span title={value} className={cn("truncate", className)} {...props}>
      {value}
    </span>
  );
}
