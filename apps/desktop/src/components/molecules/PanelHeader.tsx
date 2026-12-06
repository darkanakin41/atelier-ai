import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  title: string;
  children?: ReactNode;
  className?: string;
  titleId?: string;
};

export function PanelHeader({ title, children, className, titleId }: Props) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border px-3 py-2",
        className,
      )}
    >
      <Eyebrow id={titleId} size="md" tone="console">
        {title}
      </Eyebrow>
      {children && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>}
    </div>
  );
}
