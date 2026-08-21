import { StickyNote } from "lucide-react";
import { InlineBanner } from "@/components/molecules/InlineBanner";

type Props = {
  note: string | undefined;
  onDismiss: () => void;
};

export function HandoffNoteBanner({ note, onDismiss }: Props) {
  if (!note) return null;
  return (
    <InlineBanner tone="info" onDismiss={onDismiss} dismissLabel="Dismiss handoff note">
      <StickyNote className="size-3 shrink-0 text-sky" />
      <span className="flex-1 truncate font-mono text-micro text-foreground" role="status">
        {note}
      </span>
    </InlineBanner>
  );
}
