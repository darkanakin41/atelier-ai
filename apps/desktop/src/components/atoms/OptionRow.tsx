import type { KeyboardEvent, ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

type Props = {
  selected: boolean;
  onSelect: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  rowRef?: Ref<HTMLDivElement>;
  children: ReactNode;
};

/** A row of a single-select listbox, roving its tab stop to the selected row. */
export function OptionRow({ selected, onSelect, onKeyDown, rowRef, children }: Props) {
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
      {children}
    </div>
  );
}
