import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MachineListRow } from "@/components/molecules/MachineListRow";
import {
  connectionDisplay,
  filterMachines,
  machineRowBadge,
  machineRowDetail,
  type MachineConnection,
  type MachineEntry,
} from "@/lib/machineList";

type Props = {
  entries: MachineEntry[];
  connections: Record<string, MachineConnection>;
  selectedKey: string;
  onSelect: (key: string) => void;
  query: string;
  onQueryChange: (query: string) => void;
  // Shown under the rows, e.g. the "no remote machines yet" card.
  footer?: ReactNode;
};

export function MachineList({ entries, connections, selectedKey, onSelect, query, onQueryChange, footer }: Props) {
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const visible = filterMachines(entries, query);

  function move(event: KeyboardEvent<HTMLDivElement>, index: number) {
    const target =
      event.key === "ArrowDown"
        ? visible[index + 1]
        : event.key === "ArrowUp"
          ? visible[index - 1]
          : event.key === "Home"
            ? visible[0]
            : event.key === "End"
              ? visible[visible.length - 1]
              : undefined;
    if (!target) return;
    event.preventDefault();
    onSelect(target.key);
    rowRefs.current[target.key]?.focus();
  }

  return (
    <div className="flex min-h-0 flex-col gap-1 p-2">
      <div className="relative mb-1 border-b border-border px-1 pt-1 pb-2">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-[calc(50%+4px)] text-subtle-foreground"
          aria-hidden="true"
        />
        <Input
          id="machines-filter"
          aria-label="Filter machines"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Filter machines"
          className="h-8 pl-8 text-xs"
        />
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-start gap-2 px-2 py-4">
          <p className="text-xs text-muted-foreground">No machine matches “{query.trim()}”.</p>
          <Button size="xs" variant="outline" onClick={() => onQueryChange("")}>
            Clear filter
          </Button>
        </div>
      ) : (
        <div role="listbox" aria-label="Machines" className="flex min-h-0 flex-col gap-1 overflow-y-auto">
          {visible.map((entry, index) => {
            const connection = connections[entry.key] ?? { state: "checking" };
            const badge = machineRowBadge(entry, connection);
            return (
              <MachineListRow
                key={entry.key}
                rowRef={(el) => {
                  rowRefs.current[entry.key] = el;
                }}
                host={entry.host}
                name={entry.name}
                address={entry.address}
                dot={connectionDisplay(connection)}
                detail={machineRowDetail(entry)}
                badge={
                  badge && (
                    <Chip tone={badge.tone} variant="filled" className="rounded-sm px-1.5 font-mono">
                      {badge.label}
                    </Chip>
                  )
                }
                selected={entry.key === selectedKey}
                onSelect={() => onSelect(entry.key)}
                onKeyDown={(event) => move(event, index)}
              />
            );
          })}
        </div>
      )}
      {footer}
    </div>
  );
}
