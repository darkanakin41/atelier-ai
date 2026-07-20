import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseLabels, boardFieldClass, boardLabelClass } from "@/lib/boardQuery";

type Props = {
  id: string;
  value: unknown;
  onChange: (labels: string[]) => void;
  placeholder?: string;
};

export function BoardLabelsField({ id, value, onChange, placeholder = "bug, p1" }: Props) {
  const display = Array.isArray(value) ? (value as string[]).join(", ") : "";
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className={boardLabelClass}>
        Labels
      </Label>
      <Input
        id={id}
        type="text"
        value={display}
        onChange={(e) => onChange(parseLabels(e.target.value))}
        placeholder={placeholder}
        className={boardFieldClass}
      />
    </div>
  );
}
