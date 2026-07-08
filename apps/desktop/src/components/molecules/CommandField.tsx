import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function CommandField({ id, label, value, onChange, placeholder }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground/50">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-6 text-xs"
      />
    </div>
  );
}
