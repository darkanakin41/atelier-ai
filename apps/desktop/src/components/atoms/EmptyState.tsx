import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
  /** Takes the place of the action when that is more than a button. */
  children?: ReactNode;
};

export function EmptyState({ icon: Icon, title, description, action, className, children }: Props) {
  return (
    <div className={cn("flex flex-col items-center justify-center py-8", className)}>
      {Icon && <Icon className="size-8 mb-3 text-faint-foreground" />}
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      {description && <p className="mt-1 text-xs text-subtle-foreground">{description}</p>}
      {action && (
        <Button size="sm" variant="outline" className="mt-3" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
