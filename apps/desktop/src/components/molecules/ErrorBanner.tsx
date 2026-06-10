type Props = {
  message: string;
  onDismiss: () => void;
};

export function ErrorBanner({ message, onDismiss }: Props) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-2 py-1">
      <span className="flex-1 truncate font-mono text-[9px] text-destructive/80" role="alert">
        {message}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        className="font-mono text-[9px] text-muted-foreground/40 transition-colors hover:text-foreground"
        aria-label="Dismiss error"
      >
        <span className="text-[10px]">✕</span>
      </button>
    </div>
  );
}
