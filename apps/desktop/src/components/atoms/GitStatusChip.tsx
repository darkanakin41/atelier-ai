import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";

type Props = {
  status: string;
  className?: string;
};

function colorFor(status: string) {
  if (status === "A") return "var(--pulse)";
  if (status === "D") return "var(--destructive)";
  if (status === "?") return "var(--muted-foreground)";
  return "var(--primary)";
}

/** Git status as a chip (form + color), not color-only text — reused by
 * FileExplorer and DiffFileListItem so both read the same status the same way. */
export function GitStatusChip({ status, className }: Props) {
  const color = colorFor(status);
  return (
    <Chip
      tone="custom"
      variant="filled"
      shape="square"
      size="xs"
      className={cn("font-bold leading-none", className)}
      style={{ color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` }}
    >
      {status}
    </Chip>
  );
}
