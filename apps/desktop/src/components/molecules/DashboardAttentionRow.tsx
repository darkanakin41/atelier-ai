import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Chip } from "@/components/atoms/Chip";
import { ListRow } from "@/components/molecules/ListRow";
import type { SessionAttention } from "@/lib/workspaceTypes";
import { formatWaitingMs } from "@/lib/dashboardSections";

type Props = {
  sessionName: string;
  workspaceName: string;
  projectName: string;
  host?: string;
  attention?: SessionAttention;
  waitingMs?: number;
  onOpen: () => void;
};

export function DashboardAttentionRow({
  sessionName,
  workspaceName,
  projectName,
  host,
  attention,
  waitingMs = 0,
  onOpen,
}: Props) {
  const location = [workspaceName, projectName, host].filter(Boolean).join(" · ");
  return (
    <ListRow
      leading={<StatusDot status="blocked" />}
      trailing={
        <span className="flex min-w-0 items-center gap-2">
          <TruncatedText value={location} className="font-mono text-xs text-subtle-foreground" />
          {attention && (
            <span className="shrink-0 font-mono text-xs tabular-nums text-signal-amber">
              {formatWaitingMs(waitingMs)}
            </span>
          )}
        </span>
      }
      onClick={onOpen}
    >
      <span className="flex min-w-0 items-center gap-2">
        <TruncatedText value={sessionName} className="font-mono text-xs font-medium text-foreground" />
        {attention?.tool && (
          <Chip tone="warning" variant="filled">
            {attention.tool}
          </Chip>
        )}
        {attention?.summary && (
          <TruncatedText value={attention.summary} className="font-mono text-xs text-subtle-foreground" />
        )}
      </span>
    </ListRow>
  );
}
