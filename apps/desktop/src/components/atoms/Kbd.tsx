import type { ReactNode } from "react";

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-md border border-border bg-surface-1 px-1 font-mono text-micro text-foreground">
      {children}
    </kbd>
  );
}
