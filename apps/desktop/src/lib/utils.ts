import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// "micro" isn't a t-shirt-size keyword tailwind-merge recognizes by default, so
// without this it gets bucketed as a text-color utility and dropped whenever it's
// combined with an actual text-color class (e.g. `text-micro text-muted-foreground`).
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["micro"] }],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
