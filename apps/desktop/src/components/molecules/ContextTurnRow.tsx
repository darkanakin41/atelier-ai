import { cn } from "@/lib/utils";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";

const ROLE_STYLES: Record<string, string> = {
  user: "text-sky",
  assistant: "text-signal-amber",
};

type Props = { role: string; text: string };

export function ContextTurnRow({ role, text }: Props) {
  return (
    <div className={cn(CONSOLE_ROW_DIVIDER, "px-3 py-2")}>
      <span
        className={cn(
          "font-mono text-[8px] uppercase tracking-[0.12em]",
          ROLE_STYLES[role] ?? "text-subtle-foreground",
        )}
      >
        {role}
      </span>
      <p className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-muted-foreground">
        {text}
      </p>
    </div>
  );
}
