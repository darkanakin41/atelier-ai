import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import type { ChatChoice } from "@/lib/chat";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  /** What to show for `value`, which can be one that is not in the list. */
  shown: string;
  value: string;
  choices: ChatChoice[];
  /** Marks a setting that removes a safeguard. */
  danger?: boolean;
  onChange: (value: string) => void;
};

export function ChatSettingSelect({ label, shown, value, choices, danger, onChange }: Props) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        size="sm"
        aria-label={`${label}: ${shown}`}
        title={label}
        className={cn(
          "max-w-44 border-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground dark:bg-transparent",
          danger && "border-destructive/40 text-destructive hover:text-destructive",
        )}
      >
        <span className="truncate">{shown}</span>
      </SelectTrigger>
      <SelectContent position="popper" side="top" align="start" className="max-w-80">
        {choices.map(({ value: choice, name, description }) => (
          <SelectItem key={choice} value={choice} textValue={name}>
            <span className="flex flex-col">
              <span>{name}</span>
              {description && <span className="text-xs text-muted-foreground">{description}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
