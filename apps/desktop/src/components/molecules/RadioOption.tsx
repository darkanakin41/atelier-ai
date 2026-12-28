import { useId, type ReactNode } from "react";
import { FieldLabel } from "@/components/atoms/FieldLabel";

type Props = {
  /** The same for all the options of one choice. */
  name: string;
  label: string;
  help: string;
  checked: boolean;
  onSelect: () => void;
  /** Read out with the help. */
  children?: ReactNode;
};

export function RadioOption({ name, label, help, checked, onSelect, children }: Props) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        type="radio"
        id={id}
        name={name}
        checked={checked}
        onChange={onSelect}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        className="mt-0.5 size-4 shrink-0 accent-primary focus-ring"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <FieldLabel id={`${id}-label`} htmlFor={id}>{label}</FieldLabel>
        <div id={`${id}-help`} className="text-xs text-muted-foreground">
          <p>{help}</p>
          {children}
        </div>
      </div>
    </div>
  );
}
