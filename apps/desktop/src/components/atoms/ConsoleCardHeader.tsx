import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type ConsoleCardHeaderProps = {
  label?: string;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
  children?: React.ReactNode;
};

export function ConsoleCardHeader({ label, collapsed, onToggle, className, children }: ConsoleCardHeaderProps) {
  const labelNode = label != null ? <Eyebrow size="md" tone="console">{label}</Eyebrow> : null;

  if (onToggle) {
    const Chevron = collapsed ? ChevronRight : ChevronDown;
    return (
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          "flex w-full items-center gap-2 bg-surface-1 px-3 py-2 text-left hover:bg-surface-2",
          className,
        )}
      >
        <Chevron className="size-2.5 shrink-0 text-faint-foreground" />
        {labelNode}
        {children}
      </button>
    );
  }

  return (
    <div className={cn("bg-surface-1 px-3 py-2", className)}>
      {labelNode}
      {children}
    </div>
  );
}
