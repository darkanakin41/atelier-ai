import type { ReactNode } from "react";
import { Check } from "lucide-react";
import type { FinishStepView } from "@/lib/finishWorktree";
import { cn } from "@/lib/utils";

type Props = {
  step: FinishStepView;
  number: number;
  /** The first step that is left to do. */
  current: boolean;
  children?: ReactNode;
};

export function FinishStep({ step, number, current, children }: Props) {
  return (
    <li
      aria-current={current ? "step" : undefined}
      className={cn("flex items-start gap-3 border-b border-border px-4 py-4 last:border-b-0", current && "bg-surface-2")}
    >
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs",
          step.done ? "border-pulse/40 bg-pulse/10 text-pulse" : "border-border text-muted-foreground",
        )}
      >
        {step.done ? (
          <>
            <Check aria-hidden="true" className="size-3.5" />
            <span className="sr-only">Done</span>
          </>
        ) : (
          number
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-sm font-semibold break-words">{step.title}</h2>
        <p className="text-sm break-words text-muted-foreground">{step.detail}</p>
        {children && <div className="mt-2 flex flex-wrap items-start gap-2">{children}</div>}
      </div>
    </li>
  );
}
