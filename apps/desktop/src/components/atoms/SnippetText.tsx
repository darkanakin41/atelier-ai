import type { SnippetPart } from "@/lib/snippets";
import { cn } from "@/lib/utils";

type Props = { parts: SnippetPart[]; className?: string };

export function SnippetText({ parts, className }: Props) {
  return (
    <p
      className={cn(
        "rounded-md border border-border bg-background p-3 font-mono text-xs whitespace-pre-wrap break-words text-foreground",
        className,
      )}
    >
      {parts.map((part, i) =>
        part.variable ? <mark key={i} className="rounded-sm bg-violet/25 text-foreground">{part.text}</mark> : part.text,
      )}
    </p>
  );
}
