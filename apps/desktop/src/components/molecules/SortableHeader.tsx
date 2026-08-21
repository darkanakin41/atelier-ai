import { ChevronDown, ChevronUp } from "lucide-react";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { cn } from "@/lib/utils";

type Align = "left" | "right";

type Props = {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
  align?: Align;
};

export function SortableHeader({ label, active, dir, onClick, align = "left" }: Props) {
  const Icon = dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <th
      className={cn("px-2 py-1.5", align === "right" ? "text-right" : "text-left")}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <Eyebrow
        as="button"
        type="button"
        tone="field"
        onClick={onClick}
        className={cn(
          "inline-flex items-center gap-0.5 rounded-sm hover:text-foreground",
          align === "right" && "flex-row-reverse",
        )}
      >
        {label}
        {active && <Icon className="size-3" aria-hidden="true" />}
      </Eyebrow>
    </th>
  );
}
