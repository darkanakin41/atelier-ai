import type { PaneIdentity } from "@/lib/paneIdentity";

type Props = {
  identity: PaneIdentity | null;
};

export function PaneIdentityBadge({ identity }: Props) {
  if (!identity) return null;

  return (
    <span
      className="flex items-center gap-1 rounded px-1 font-mono text-[10px] text-muted-foreground/60 transition-colors"
      title={identity.label}
    >
      <span
        aria-hidden="true"
        className="inline-block size-1.5 shrink-0 rounded-[1px]"
        style={{ backgroundColor: identity.color }}
      />
      {identity.label}
    </span>
  );
}
