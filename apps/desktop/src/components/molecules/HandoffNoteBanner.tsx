import { StickyNote } from "lucide-react";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  note: string | undefined;
  onDismiss: () => void;
};

export function HandoffNoteBanner({ note, onDismiss }: Props) {
  if (!note) return null;
  return (
    <InlineBanner tone="info" onDismiss={onDismiss} dismissLabel="Dismiss handoff note">
      <StickyNote className="size-3 shrink-0 text-sky" />
      <TruncatedText value={note} role="status" className="flex-1 font-mono text-micro text-foreground" />
    </InlineBanner>
  );
}
