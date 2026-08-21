import { Label } from "@/components/ui/label";
import { fieldLabelClass } from "@/lib/classNames";

type Props = {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
};

export function FormRow({ label, htmlFor, children }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label
        htmlFor={htmlFor}
        className={fieldLabelClass}
      >
        {label}
      </Label>
      {children}
    </div>
  );
}
