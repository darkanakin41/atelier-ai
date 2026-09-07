import { InlineBanner } from "@/components/molecules/InlineBanner";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  message: string;
  onDismiss?: () => void;
  /** Renders the full message wrapped across lines instead of a single-line
   * ellipsis recoverable only via hover — for errors worth reading in full
   * rather than skimming (#488). */
  wrap?: boolean;
};

export function ErrorBanner({ message, onDismiss, wrap = false }: Props) {
  return (
    <InlineBanner tone="danger" onDismiss={onDismiss} dismissLabel="Dismiss error">
      {wrap ? (
        <span role="alert" className="min-w-0 flex-1 whitespace-normal break-words font-mono text-micro text-destructive">
          {message}
        </span>
      ) : (
        <TruncatedText value={message} role="alert" className="flex-1 font-mono text-micro text-destructive" />
      )}
    </InlineBanner>
  );
}
