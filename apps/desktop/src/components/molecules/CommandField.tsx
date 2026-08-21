import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";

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
      <Eyebrow as={Label} size="md" tone="console" htmlFor={id}>
        {label}
      </Eyebrow>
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
