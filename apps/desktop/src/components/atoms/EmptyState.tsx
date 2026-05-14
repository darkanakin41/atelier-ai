import { cn } from "@/lib/utils";

type Props = {
  message: string;
  className?: string;
};

export function EmptyState({ message, className }: Props) {
  return (
    <p className={cn("px-3 py-2 font-mono text-[10px] text-muted-foreground/30", className)}>
      {message}
    </p>
  );
}
