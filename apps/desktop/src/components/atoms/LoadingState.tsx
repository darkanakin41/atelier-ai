import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { cn } from "@/lib/utils";

type Props = {
  label?: string;
  className?: string;
};

export function LoadingState({ label = "Loading…", className }: Props) {
  return (
    <div role="status" className={cn("flex items-center gap-2 px-3 py-2", className)}>
      <LoadingSpinner className="size-3" />
      <span className="font-mono text-micro text-subtle-foreground">{label}</span>
    </div>
  );
}
