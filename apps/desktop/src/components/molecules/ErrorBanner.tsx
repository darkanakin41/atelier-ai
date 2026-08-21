import { InlineBanner } from "@/components/molecules/InlineBanner";

type Props = {
  message: string;
  onDismiss?: () => void;
};

export function ErrorBanner({ message, onDismiss }: Props) {
  return (
    <InlineBanner tone="danger" onDismiss={onDismiss} dismissLabel="Dismiss error">
      <span className="flex-1 truncate font-mono text-micro text-destructive" role="alert">
        {message}
      </span>
    </InlineBanner>
  );
}
