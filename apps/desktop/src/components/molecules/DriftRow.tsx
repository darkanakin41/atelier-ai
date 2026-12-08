import type { ReactNode } from "react";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  section: string;
  title: ReactNode;
  detail?: ReactNode;
  // Status chips and actions on the right.
  trailing?: ReactNode;
  // Full-width content under the title, such as a failed command's output.
  children?: ReactNode;
};

/** One line of a machine's differences from its profile, or of a sync run. */
export function DriftRow({ section, title, detail, trailing, children }: Props) {
  return (
    <li className="flex items-start gap-4 border-b border-border px-4 py-3 last:border-b-0">
      <Eyebrow tone="section" className="mt-0.5 w-20 shrink-0 font-mono uppercase">
        {section}
      </Eyebrow>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium">{title}</span>
        {detail && <span className="min-w-0 break-words text-xs text-muted-foreground">{detail}</span>}
        {children}
      </div>
      {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
    </li>
  );
}
