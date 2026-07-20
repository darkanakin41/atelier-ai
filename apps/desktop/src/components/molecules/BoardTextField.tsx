import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { str, boardFieldClass, boardLabelClass } from "@/lib/boardQuery";

type Props = {
  id: string;
  label: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function BoardTextField({ id, label, value, onChange, placeholder }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className={boardLabelClass}>
        {label}
      </Label>
      <Input
        id={id}
        type="text"
        value={str(value)}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={boardFieldClass}
      />
    </div>
  );
}
