import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
};

export function FormRow({ label, htmlFor, children }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <Eyebrow as={Label} htmlFor={htmlFor} tone="field">
        {label}
      </Eyebrow>
      {children}
    </div>
  );
}
