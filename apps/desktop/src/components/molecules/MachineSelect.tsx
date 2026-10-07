import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Monitor, Server } from "lucide-react";

// Radix Select reserves "" for "no selection", so the local machine needs a
// sentinel value of its own.
const LOCAL = "__local__";

type Props = {
  id: string;
  // undefined = this machine.
  host?: string;
  hosts: string[];
  onChange: (host: string | undefined) => void;
};

export function MachineSelect({ id, host, hosts, onChange }: Props) {
  return (
    <Select value={host ?? LOCAL} onValueChange={(v) => onChange(v === LOCAL ? undefined : v)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={LOCAL}>
          <Monitor aria-hidden className="size-3.5" />
          This machine
        </SelectItem>
        {hosts.map((alias) => (
          <SelectItem key={alias} value={alias}>
            <Server aria-hidden className="size-3.5" />
            {alias}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
