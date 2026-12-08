import { useId, type Ref } from "react";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
};

/** A labelled monospace text input with its validation message underneath. */
export function TextField({ label, value, onChange, onBlur, placeholder, error, disabled, inputRef }: Props) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Eyebrow as={Label} htmlFor={id} tone="field">
        {label}
      </Eyebrow>
      <Input
        id={id}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        disabled={disabled}
        className="font-mono text-xs"
      />
      {error && <p className="font-mono text-xs text-destructive">{error}</p>}
    </div>
  );
}
