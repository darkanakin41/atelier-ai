import { useId, useState } from "react";
import { Bell, ChevronDown, ChevronUp } from "lucide-react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { Button } from "@/components/ui/button";
import { MachineFilter } from "@/components/molecules/MachineFilter";
import { MachineUnreachableNotice } from "@/components/molecules/MachineUnreachableNotice";
import { LiveSessionRow } from "@/components/organisms/LiveSessionRow";
import { useConfirm } from "@/lib/useConfirm";
import {
  countByMachine,
  filterByMachine,
  foldIdleSessions,
  liveSessionsHeadline,
  type LiveSession,
} from "@/lib/liveSessions";
import type { UnreachableMachine } from "@/lib/useMachineReachability";

type Props = {
  // Already sorted: Needs you, Working, Done, Idle.
  sessions: LiveSession[];
  compact?: boolean;
  unreachable?: UnreachableMachine[];
  probing?: string[];
  onRetryMachine?: (host: string) => void;
  onOpenMachines: () => void;
  onOpenAttentionQueue?: () => void;
  onOpenSession: (session: LiveSession) => void;
  onAnswer: (session: LiveSession) => void;
  onInterrupt: (session: LiveSession) => void;
  onKill: (session: LiveSession) => void;
};

/** Mission Control: every live agent session on every machine, the ones that need you first. */
export function LiveSessions({
  sessions,
  compact,
  unreachable = [],
  probing = [],
  onRetryMachine,
  onOpenMachines,
  onOpenAttentionQueue,
  onOpenSession,
  onAnswer,
  onInterrupt,
  onKill,
}: Props) {
  const headingId = useId();
  const [machine, setMachine] = useState<string | null>(null);
  const [idleExpanded, setIdleExpanded] = useState(false);
  const { confirm, confirmDialogJsx } = useConfirm();

  const machines = countByMachine(sessions);
  const activeMachine = machine !== null && machines.some((m) => m.machine === machine) ? machine : null;
  const filtered = filterByMachine(sessions, activeMachine);
  const { visible, foldedIdle } = foldIdleSessions(filtered, idleExpanded);
  const canFold = foldIdleSessions(filtered, false).foldedIdle > 0;
  const allIdle = sessions.length > 0 && sessions.every((s) => s.status === "idle");
  const columns = compact ? 5 : 8;

  async function confirmKill(session: LiveSession) {
    const proceed = await confirm({
      title: `Kill ${session.sessionName}?`,
      description: "The agent process stops and its pane closes. Its transcript stays on disk.",
      confirmLabel: "Kill session",
      destructive: true,
    });
    if (proceed) onKill(session);
  }

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      {confirmDialogJsx}
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <h2 id={headingId} className="m-0 text-[15px] leading-tight font-semibold">
          Live
        </h2>
        <span className="font-mono text-xs text-subtle-foreground">{liveSessionsHeadline(sessions)}</span>
        <span className="flex-1" />
        {machines.length > 1 && (
          <MachineFilter
            machines={machines}
            total={sessions.length}
            value={activeMachine}
            onChange={setMachine}
            compact={compact}
          />
        )}
        {onOpenAttentionQueue && (
          <Button size="sm" variant="ghost" onClick={onOpenAttentionQueue} className="gap-1.5">
            <Bell aria-hidden="true" className="size-3.5" />
            Attention queue
          </Button>
        )}
      </div>

      {unreachable.map((m) => (
        <MachineUnreachableNotice
          key={m.host}
          machine={m.host}
          reason={m.reason}
          checking={probing.includes(m.host)}
          onRetry={() => onRetryMachine?.(m.host)}
          onOpenMachines={onOpenMachines}
        />
      ))}

      {sessions.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          <StatusDot tone="muted" size="md" label="Nothing running" />
          <span>
            <strong className="font-medium text-foreground">Nothing running.</strong> Open a workspace from Resume, or
            start one with New workspace.
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <table className="w-full table-fixed border-collapse">
            {compact ? (
              <colgroup>
                <col className="w-[27%]" />
                <col />
                <col className="w-[7.5rem]" />
                <col className="w-[7rem]" />
                <col className="w-[5.25rem]" />
              </colgroup>
            ) : (
              <colgroup>
                <col className="w-[6.75rem]" />
                <col className="w-[19%]" />
                <col />
                <col className="w-[7.25rem]" />
                <col className="w-[6.5rem]" />
                <col className="w-[4.5rem]" />
                <col className="w-[7rem]" />
                <col className="w-[6.5rem]" />
              </colgroup>
            )}
            <thead>
              <tr className="bg-surface-2 text-left font-mono text-xs font-medium whitespace-nowrap text-muted-foreground">
                {!compact && <th scope="col" className="h-8 px-3 font-medium">Status</th>}
                <th scope="col" className="h-8 px-3 font-medium">Session</th>
                <th scope="col" className="h-8 px-3 font-medium">Activity</th>
                <th scope="col" className="h-8 px-3 font-medium">Machine</th>
                {!compact && <th scope="col" className="h-8 px-3 font-medium">Agent</th>}
                {!compact && <th scope="col" className="h-8 px-3 font-medium">Running</th>}
                <th scope="col" className="h-8 px-3 font-medium">Usage</th>
                <th scope="col" className="h-8 px-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((session) => (
                <LiveSessionRow
                  key={session.key}
                  session={session}
                  columns={columns}
                  compact={compact}
                  muted={allIdle}
                  onOpen={() => onOpenSession(session)}
                  onAnswer={() => onAnswer(session)}
                  onInterrupt={() => onInterrupt(session)}
                  onKill={() => void confirmKill(session)}
                />
              ))}
              {canFold && (
                <tr className="border-t border-border/60">
                  <td colSpan={columns} className="px-3 py-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-expanded={idleExpanded}
                      onClick={() => setIdleExpanded((v) => !v)}
                      className="gap-1"
                    >
                      {idleExpanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                      {idleExpanded
                        ? "Hide idle sessions"
                        : `Show ${foldedIdle} idle session${foldedIdle === 1 ? "" : "s"}`}
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
