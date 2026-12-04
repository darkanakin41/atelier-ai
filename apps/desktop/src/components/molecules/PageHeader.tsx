import type { ReactNode, Ref } from "react";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { cn } from "@/lib/utils";

type Props = {
  eyebrow?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  titleId?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  titleTabIndex?: number;
  className?: string;
};

export function PageHeader({
  eyebrow,
  title,
  meta,
  actions,
  titleId,
  titleRef,
  titleTabIndex,
  className,
}: Props) {
  return (
    <div className={cn("flex items-start gap-4", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <Eyebrow tone="section" className="block">
            {eyebrow}
          </Eyebrow>
        )}
        <h1
          id={titleId}
          ref={titleRef}
          tabIndex={titleTabIndex}
          className="mt-1 text-xl font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
        {meta && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {meta}
          </div>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">{actions}</div>}
    </div>
  );
}
