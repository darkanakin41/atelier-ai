import { StatusDot } from "@/components/atoms/StatusDot";

type Props = {
  sessionName: string;
  workspaceName: string;
  projectName: string;
  onOpen: () => void;
};

export function DashboardAttentionRow({ sessionName, workspaceName, projectName, onOpen }: Props) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left transition-colors hover:bg-surface-1"
    >
      <StatusDot status="blocked" />
      <span className="truncate font-mono text-xs font-medium">{sessionName}</span>
      <span className="ml-auto shrink-0 truncate font-mono text-micro text-subtle-foreground">
        {workspaceName} · {projectName}
      </span>
    </button>
  );
}
