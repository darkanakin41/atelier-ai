import type { KeyboardEvent, ReactNode, Ref } from "react";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { OptionRow } from "@/components/atoms/OptionRow";
import { StatusDot, type StatusDotTone } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import type { MachineHost } from "@/lib/machineList";

type Props = {
  host?: MachineHost;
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
    <OptionRow selected={selected} onSelect={onSelect} onKeyDown={onKeyDown} rowRef={rowRef}>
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
    </OptionRow>
  );
}
