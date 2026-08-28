import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { parseLabels, boardFieldClass } from "@/lib/boardQuery";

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
      <Eyebrow as={Label} htmlFor={id} tone="field">
        Labels
      </Eyebrow>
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
