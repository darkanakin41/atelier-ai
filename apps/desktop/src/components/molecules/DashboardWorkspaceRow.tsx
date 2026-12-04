import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { ListRow } from "@/components/molecules/ListRow";
import type { SessionStatus } from "@/lib/sessionStatus";

type Props = {
  name: string;
  projectName: string;
  status: SessionStatus;
  meta: string;
  onOpen: () => void;
};

// `meta` carries whichever trailing detail fits the band this row is used in
// (a live session count for "Running now", a relative last-opened time for
// "Pick up where you left off").
export function DashboardWorkspaceRow({ name, projectName, status, meta, onOpen }: Props) {
  return (
    <ListRow
      leading={<StatusDot status={status} />}
      trailing={<span className="shrink-0 font-mono text-xs text-subtle-foreground">{meta}</span>}
      onClick={onOpen}
    >
      <span className="flex min-w-0 items-center gap-2">
        <TruncatedText value={name} className="font-mono text-xs font-medium text-foreground" />
        <TruncatedText value={projectName} className="font-mono text-xs text-subtle-foreground" />
      </span>
    </ListRow>
  );
}
