import { Switch } from "@/components/ui/switch";

export function ToggleRow({ id, label, checked, disabled, helper, onChange }: {
  id: string; label: string; checked: boolean; disabled?: boolean; helper?: string; onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className={`font-mono text-xs ${disabled ? "text-subtle-foreground" : "text-foreground"}`}>
          {label}
        </label>
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
          aria-describedby={helper ? `${id}-helper` : undefined}
        />
      </div>
      {helper && (
        <p id={`${id}-helper`} className="font-mono text-micro text-subtle-foreground">
          {helper}
        </p>
      )}
    </div>
  );
}
