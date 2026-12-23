import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  path: string;
  status: string;
  /** Gets the row's button, for the focus to come back to. */
  onOpen: (row: HTMLButtonElement) => void;
  /** Grid columns, the status and path ones included. */
  className: string;
  children: ReactNode;
};

export function CompareFileRow({ path, status, onOpen, className, children }: Props) {
  return (
    <li className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(event) => onOpen(event.currentTarget)}
        className={cn("grid w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-surface-2 focus-ring", className)}
      >
        <GitStatusChip status={status} className="justify-self-start" />
        <TruncatedText value={path} className="min-w-0 font-mono text-xs text-foreground" />
        {children}
      </button>
    </li>
  );
}
