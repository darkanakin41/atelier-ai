import type { PaneIdentity } from "@/lib/paneIdentity";
import { Chip } from "@/components/atoms/Chip";

type Props = {
  identity: PaneIdentity | null;
};

export function PaneIdentityBadge({ identity }: Props) {
  if (!identity) return null;

  return (
    <Chip
      variant="ghost"
      className="min-w-0 max-w-[30%] shrink gap-1 font-mono transition-colors"
      title={identity.label}
    >
      <span
        aria-hidden="true"
        className="inline-block size-1.5 shrink-0 rounded-[1px]"
        style={{ backgroundColor: identity.color }}
      />
      <span className="truncate">{identity.label}</span>
    </Chip>
  );
}
