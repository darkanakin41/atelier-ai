import { Label } from "@/components/ui/label";

type Props = {
  label: string;
  children: React.ReactNode;
};

export function FormRow({ label, children }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
        {label}
      </Label>
      {children}
    </div>
  );
}
