import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  icon: LucideIcon;
  title: string;
} & ButtonHTMLAttributes<HTMLButtonElement>;

export function IconButton({ icon: Icon, title, className, ...rest }: Props) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className={cn(
        "shrink-0 rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent",
        className,
      )}
      {...rest}
    >
      <Icon className="size-2.5" />
    </button>
  );
}
