import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { CONSOLE_HEADER_LABEL } from "@/lib/consoleStyles";

type ConsoleCardHeaderProps = {
  label?: string;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
  children?: React.ReactNode;
};

export function ConsoleCardHeader({ label, collapsed, onToggle, className, children }: ConsoleCardHeaderProps) {
  const labelNode = label != null ? <span className={CONSOLE_HEADER_LABEL}>{label}</span> : null;

  if (onToggle) {
    const Chevron = collapsed ? ChevronRight : ChevronDown;
    return (
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          "flex w-full items-center gap-2 bg-muted/25 px-3 py-2 text-left hover:bg-muted/40",
          className,
        )}
      >
        <Chevron className="size-2.5 shrink-0 text-muted-foreground/40" />
        {labelNode}
        {children}
      </button>
    );
  }

  return (
    <div className={cn("bg-muted/25 px-3 py-2", className)}>
      {labelNode}
      {children}
    </div>
  );
}
