import { cn } from "@/lib/utils";
import type { PaneIdentity } from "@/lib/paneIdentity";

type Props = {
  identity: PaneIdentity | null;
  onClick?: () => void;
  title?: string;
};

const BADGE_CLASS =
  "flex items-center gap-1 rounded px-1 font-mono text-[10px] text-muted-foreground/60 transition-colors";

export function PaneIdentityBadge({ identity, onClick, title }: Props) {
  if (!identity) return null;

  const swatch = (
    <span
      aria-hidden="true"
      className="inline-block size-1.5 shrink-0 rounded-[1px]"
      style={{ backgroundColor: identity.color }}
    />
  );

  if (!onClick) {
    return (
      <span className={BADGE_CLASS} title={title ?? identity.label}>
        {swatch}
        {identity.label}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cn(BADGE_CLASS, "hover:bg-muted/60 hover:text-foreground")}
      tabIndex={-1}
      title={title ?? identity.label}
    >
      {swatch}
      {identity.label}
    </button>
  );
}
