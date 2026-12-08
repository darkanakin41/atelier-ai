import type { KeyboardEvent, ReactNode, Ref } from "react";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { StatusDot, type StatusDotTone } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";

type Props = {
  // undefined = this machine.
  host?: string;
  name: string;
  address: string;
  dot: { tone: StatusDotTone; label: string };
  detail?: string;
  badge?: ReactNode;
  selected: boolean;
  onSelect: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  rowRef?: Ref<HTMLDivElement>;
};

export function MachineListRow({ host, name, address, dot, detail, badge, selected, onSelect, onKeyDown, rowRef }: Props) {
  return (
    <div
      ref={rowRef}
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        "flex min-h-12 cursor-pointer items-center gap-2 rounded-md border-l-2 border-transparent px-2 py-2 text-muted-foreground outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        selected && "border-l-primary bg-accent text-foreground",
      )}
    >
      <StatusDot tone={dot.tone} label={dot.label} />
      <MachineIndicator host={host} className="size-4 shrink-0 text-muted-foreground" decorative />
      <div className="flex min-w-0 flex-1 flex-col">
        <TruncatedText value={name} className="text-sm font-medium text-foreground" />
        <TruncatedText value={address} className="font-mono text-xs text-subtle-foreground" />
      </div>
      {(detail || badge) && (
        <div className="flex shrink-0 flex-col items-end gap-1">
          {detail && <span className="text-xs text-subtle-foreground">{detail}</span>}
          {badge}
        </div>
      )}
    </div>
  );
}
