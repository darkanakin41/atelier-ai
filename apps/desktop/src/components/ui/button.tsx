import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center rounded-md border border-transparent",
    "text-sm whitespace-nowrap transition-all outline-none select-none",
    "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    "active:translate-y-px disabled:pointer-events-none disabled:opacity-40 disabled:grayscale",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "bg-primary-fill text-primary-foreground hover:bg-primary-fill/85",
        outline:
          "border-border bg-transparent text-foreground hover:bg-muted hover:border-border/60",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/70",
        ghost:
          "hover:bg-muted text-muted-foreground hover:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive border-destructive/20 hover:bg-destructive/15",
        link:
          "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:  "h-8 gap-1.5 px-3",
        xs:       "h-6 gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm:       "h-7 gap-1 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        lg:       "h-9 gap-1.5 px-3.5",
        icon:     "size-8",
        "icon-xs":"size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":"size-7 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg":"size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
