import type { KeyboardEvent, Ref } from "react";
import { Layers } from "lucide-react";
import { OptionRow } from "@/components/atoms/OptionRow";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  name: string;
  summary: string;
  machines: string;
  selected: boolean;
  onSelect: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  rowRef?: Ref<HTMLDivElement>;
};

export function ProfileListRow({ name, summary, machines, selected, onSelect, onKeyDown, rowRef }: Props) {
  return (
    <OptionRow selected={selected} onSelect={onSelect} onKeyDown={onKeyDown} rowRef={rowRef}>
      <Layers className="size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col">
        <TruncatedText value={name} className="text-sm font-medium text-foreground" />
        <span className="text-xs text-subtle-foreground">{summary}</span>
      </div>
      <span className="shrink-0 text-xs text-subtle-foreground">{machines}</span>
    </OptionRow>
  );
}
