type Props = {
  show: boolean;
  onOpenSettings: () => void;
};

export function FirstRunHint({ show, onOpenSettings }: Props) {
  if (!show) return null;

  return (
    <div className="mb-4 flex flex-col gap-1.5 rounded border border-border/60 bg-card/40 px-3 py-2.5">
      <p className="text-xs text-foreground">
        <span className="font-medium">This machine</span> is selected below — pick a folder and
        agent to create your first workspace.
      </p>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
        <span>Want to use a paired machine or remote backend?</span>
        <button
          type="button"
          onClick={onOpenSettings}
          className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          Configure it in Settings
        </button>
      </div>
    </div>
  );
}
