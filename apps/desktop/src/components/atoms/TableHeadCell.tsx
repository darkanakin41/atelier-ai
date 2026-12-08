import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export function TableHeadCell({ className, ...props }: ComponentPropsWithoutRef<"th">) {
  return (
    <th
      scope="col"
      className={cn(
        "px-4 py-2 text-left font-mono text-micro font-medium tracking-[0.08em] text-subtle-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}
