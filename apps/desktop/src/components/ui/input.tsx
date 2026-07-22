import * as React from "react"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded border border-input bg-muted/40 px-2.5 py-1",
        "font-mono text-sm text-foreground placeholder:text-muted-foreground/50",
        "transition-all outline-none",
        "focus-visible:border-primary focus-visible:bg-muted/60",
        "focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:opacity-40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
