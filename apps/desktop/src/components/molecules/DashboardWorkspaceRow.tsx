import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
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
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left transition-colors hover:bg-surface-1"
    >
      <StatusDot status={status} />
      <TruncatedText value={name} className="font-mono text-xs font-medium" />
      <TruncatedText value={projectName} className="font-mono text-micro text-subtle-foreground" />
      <span className="ml-auto shrink-0 font-mono text-micro text-subtle-foreground">{meta}</span>
    </button>
  );
}
