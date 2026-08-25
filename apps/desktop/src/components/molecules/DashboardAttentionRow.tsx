import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";

type Props = {
  sessionName: string;
  workspaceName: string;
  projectName: string;
  onOpen: () => void;
};

export function DashboardAttentionRow({ sessionName, workspaceName, projectName, onOpen }: Props) {
  const location = `${workspaceName} · ${projectName}`;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left transition-colors hover:bg-surface-1"
    >
      <StatusDot status="blocked" />
      <TruncatedText value={sessionName} className="font-mono text-xs font-medium" />
      <TruncatedText value={location} className="ml-auto shrink-0 font-mono text-micro text-subtle-foreground" />
    </button>
  );
}
