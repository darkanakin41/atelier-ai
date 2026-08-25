import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full min-w-0 rounded-md border border-input bg-surface-1 px-2.5 py-1.5",
        "font-mono text-sm text-foreground placeholder:text-subtle-foreground",
        "transition-all outline-none",
        "focus-visible:border-primary",
        "focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:opacity-40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
