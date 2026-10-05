import type { ReactNode } from "react";

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd
      className="border border-border bg-surface-1 rounded-md px-1 font-mono text-micro"
      style={{ color: "var(--primary)" }}
    >
      {children}
    </kbd>
  );
}
