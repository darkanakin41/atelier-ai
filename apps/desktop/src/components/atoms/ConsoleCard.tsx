import { cn } from "@/lib/utils";

type ConsoleCardProps = React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "section";
};

export function ConsoleCard({ as: Comp = "div", className, ...props }: ConsoleCardProps) {
  return (
    <Comp
      className={cn("overflow-hidden rounded-sm border border-border bg-card/50", className)}
      {...props}
    />
  );
}
