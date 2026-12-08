import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MachineCount } from "@/lib/liveSessions";

const ALL = "__all__";

type Props = {
  machines: MachineCount[];
  total: number;
  // null = every machine.
  value: string | null;
  onChange: (machine: string | null) => void;
  compact?: boolean;
};

/** Narrows a list to one machine, with the item count per machine. */
export function MachineFilter({ machines, total, value, onChange, compact }: Props) {
  const current = value ?? ALL;
  const labels: Record<string, string> = { [ALL]: `All ${total}` };
  for (const m of machines) labels[m.machine] = `${m.machine} ${m.count}`;
  const change = (next: string) => onChange(next === ALL ? null : next);

  if (compact) {
    return (
      <Select value={current} onValueChange={change}>
        <SelectTrigger size="sm" aria-label="Machine" className="font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All machines</SelectItem>
          {machines.map((m) => (
            <SelectItem key={m.machine} value={m.machine}>
              {labels[m.machine]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <SegmentedControl
      ariaLabel="Machine"
      value={current}
      options={[ALL, ...machines.map((m) => m.machine)]}
      labels={labels}
      onChange={change}
    />
  );
}
