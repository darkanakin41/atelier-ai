import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { ListRow } from "@/components/molecules/ListRow";

type Props = {
  sessionName: string;
  workspaceName: string;
  projectName: string;
  onOpen: () => void;
};

export function DashboardAttentionRow({ sessionName, workspaceName, projectName, onOpen }: Props) {
  const location = `${workspaceName} · ${projectName}`;
  return (
    <ListRow
      leading={<StatusDot status="blocked" />}
      trailing={<TruncatedText value={location} className="font-mono text-xs text-subtle-foreground" />}
      onClick={onOpen}
    >
      <TruncatedText value={sessionName} className="font-mono text-xs font-medium text-foreground" />
    </ListRow>
  );
}
