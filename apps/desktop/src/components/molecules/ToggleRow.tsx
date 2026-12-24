import { RotateCcw } from "lucide-react";
import { FieldLabel } from "@/components/atoms/FieldLabel";
import { IconButton } from "@/components/atoms/IconButton";
import { ModifiedBadge } from "@/components/atoms/ModifiedBadge";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

type Props = {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  helper?: string;
  /** Set when the value differs from its default — shows the modified badge
   *  and, with onReset, a reset affordance. */
  modified?: boolean;
  onReset?: () => void;
  onChange: (v: boolean) => void;
};

export function ToggleRow({ id, label, checked, disabled, helper, modified, onReset, onChange }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <FieldLabel
            htmlFor={id}
            className={cn(disabled && "text-subtle-foreground")}
          >
            {label}
          </FieldLabel>
          {modified && <ModifiedBadge />}
        </div>
        <div className="flex items-center gap-1">
          {modified && onReset && (
            <IconButton icon={RotateCcw} label={`Reset ${label}`} size="sm" onClick={onReset} className="-my-1" />
          )}
          <Switch
            id={id}
            checked={checked}
            disabled={disabled}
            onCheckedChange={onChange}
            aria-describedby={helper ? `${id}-helper` : undefined}
          />
        </div>
      </div>
      {helper && (
        <p id={`${id}-helper`} className="text-xs text-subtle-foreground">
          {helper}
        </p>
      )}
    </div>
  );
}
