import { InlineBanner } from "@/components/molecules/InlineBanner";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  message: string;
  onDismiss?: () => void;
};

export function ErrorBanner({ message, onDismiss }: Props) {
  return (
    <InlineBanner tone="danger" onDismiss={onDismiss} dismissLabel="Dismiss error">
      <TruncatedText value={message} role="alert" className="flex-1 font-mono text-micro text-destructive" />
    </InlineBanner>
  );
}
