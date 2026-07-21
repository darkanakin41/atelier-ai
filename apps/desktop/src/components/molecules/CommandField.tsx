import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CONSOLE_HEADER_LABEL } from "@/lib/consoleStyles";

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
      <Label htmlFor={id} className={cn(CONSOLE_HEADER_LABEL, "font-mono")}>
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
