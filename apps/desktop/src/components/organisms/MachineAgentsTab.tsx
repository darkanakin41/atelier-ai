import { Check, Minus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/atoms/Chip";
import { Skeleton } from "@/components/ui/skeleton";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { SectionCard } from "@/components/molecules/SectionCard";
import { AGENTS, type AgentId } from "@/lib/agents";
import { machineAgentRows, type MachineAgents } from "@/lib/machineAgents";

type Props = {
  machineName: string;
  status: "loading" | "ready" | "error";
  report?: MachineAgents;
  error?: string;
  onRecheck: () => void;
  // The machine's profile, when it has one: each agent's rule label, and the
  // agents Update can bring to a newer release (Latest or Stable, installed).
  profile?: {
    rules: Partial<Record<AgentId, string>>;
    updatable: AgentId[];
    busy: boolean;
    onUpdate: (agentId: AgentId) => void;
  };
};

const HEADER = "px-4 py-2 text-left font-mono text-micro font-medium tracking-[0.08em] text-subtle-foreground uppercase";

export function MachineAgentsTab({ machineName, status, report, error, onRecheck, profile }: Props) {
  const rows = report ? machineAgentRows(report) : [];
  return (
    <div className="flex flex-col gap-4">
      {status === "error" && error && <ErrorBanner wrap message={`Couldn't check the agents on ${machineName}: ${error}`} />}
      <SectionCard
        title="Agent CLIs"
        actions={
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={onRecheck} disabled={status === "loading"}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {status === "loading" ? "Checking…" : "Check again"}
          </Button>
        }
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={HEADER}>Agent</th>
              <th scope="col" className={HEADER}>State</th>
              <th scope="col" className={HEADER}>Version</th>
              {profile && <th scope="col" className={HEADER}>Profile</th>}
              <th scope="col" className={HEADER}>Path</th>
              {profile && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {status === "loading" &&
              Object.values(AGENTS).map((agent) => (
                <tr key={agent.label} className="h-11 border-b border-border last:border-b-0">
                  <td className="px-4 font-medium">{agent.label}</td>
                  <td className="px-4" colSpan={profile ? 5 : 3}>
                    <Skeleton className="h-3 w-40" />
                  </td>
                </tr>
              ))}
            {rows.map((row) => (
              <tr key={row.id} className="h-11 border-b border-border last:border-b-0">
                <td className="px-4">
                  <span className="block font-medium">{row.label}</span>
                  <span className="block font-mono text-xs text-subtle-foreground">{row.binary}</span>
                </td>
                <td className="px-4">
                  {row.installed ? (
                    <Chip tone="neutral" variant="outline" className="gap-1 rounded-sm font-mono">
                      <Check className="size-3" aria-hidden="true" />
                      Installed
                    </Chip>
                  ) : (
                    <Chip tone="muted" variant="outline" className="gap-1 rounded-sm font-mono">
                      <Minus className="size-3" aria-hidden="true" />
                      Not found
                    </Chip>
                  )}
                </td>
                <td className="px-4 font-mono text-xs">{row.version ?? (row.installed ? "Unknown" : "")}</td>
                {profile && (
                  <td className="px-4 text-xs text-muted-foreground">
                    {profile.rules[row.id] ?? "Not in profile"}
                  </td>
                )}
                <td className="max-w-0 px-4">
                  {row.path && <TruncatedText value={row.path} className="font-mono text-xs text-subtle-foreground" />}
                </td>
                {profile && (
                  <td className="px-4 text-right">
                    {row.installed && profile.updatable.includes(row.id) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={profile.busy}
                        onClick={() => profile.onUpdate(row.id)}
                        aria-label={`Update ${row.label}`}
                      >
                        Update
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {status === "error" && (
              <tr>
                <td colSpan={profile ? 6 : 4} className="px-4 py-3 text-xs text-subtle-foreground">
                  No result. Check again once the machine answers.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </SectionCard>
      <p className="text-xs text-subtle-foreground">
        Atelier looks in ~/.local/bin and ~/.opencode/bin first, where the vendor installers put the CLI, then on the
        PATH of the login shell.
      </p>
    </div>
  );
}
