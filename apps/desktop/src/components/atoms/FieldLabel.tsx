import { cn } from "@/lib/utils";
import type { ComponentPropsWithoutRef, ElementType } from "react";

type Props<T extends ElementType> = { as?: T } & Omit<
  ComponentPropsWithoutRef<T>,
  "as"
>;

/** A form-control label: sans, sentence case, foreground — distinct from the
 *  uppercase mono Eyebrow that names sections. */
export function FieldLabel<T extends ElementType = "label">({
  as,
  className,
  ...props
}: Props<T>) {
  const Tag = (as ?? "label") as ElementType;
  return <Tag className={cn("font-sans text-sm font-medium text-foreground", className)} {...props} />;
}
