import { useId, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { AccountRow, type AccountRowDot } from "@/components/molecules/AccountRow";
import { ManagedAccountsSection } from "@/components/molecules/ManagedAccountsSection";
import { accountDot, accountSummary, type MachineRow } from "@/lib/claudeAccount";
import type { RegisteredSshHost } from "@/store/sshHosts";

type Props = {
  row: MachineRow;
  // undefined = the local machine; otherwise the SSH host this row connects to.
  host?: RegisteredSshHost;
  onEditHost?: () => void;
  onRemoveHost?: () => void;
};

export function MachineCard({ row, host, onEditHost, onRemoveHost }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const panelId = useId();
  const pending = row.state === "pending" || !row.account;
  const account = row.account;

  const dot: AccountRowDot = pending || !account ? { status: "idle" } : { status: accountDot(account.status) };
  const lines =
    !pending && account?.status === "ok"
      ? [account.email, account.organizationName, account.displayName].filter((v): v is string => !!v)
      : undefined;
  const placeholder = pending || !account ? "Checking…" : accountSummary(account);
  const errorTooltip = !pending && account?.status === "error" ? (account.error ?? undefined) : undefined;

  return (
    <div className="rounded border border-border/40">
      <ConsoleCardHeader collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} panelId={panelId} className="rounded-t">
        <AccountRow label={row.label} dot={dot} caption="Currently logged in" lines={lines} placeholder={placeholder} errorTooltip={errorTooltip} />
      </ConsoleCardHeader>
      {!collapsed && (
        <div id={panelId} className="flex flex-col gap-3 border-t border-border/40 px-3 py-3">
          {host && (
            <div className="flex items-center justify-between gap-2">
              <TruncatedText
                value={`${host.user ? `${host.user}@` : ""}${host.hostname}${host.port ? `:${host.port}` : ""}`}
                className="font-mono text-micro text-muted-foreground"
              />
              <div className="flex gap-1">
                <Button variant="ghost" size="icon-xs" onClick={onEditHost} aria-label={`Edit ${host.alias}`}>
                  <Pencil className="size-3" />
                </Button>
                <Button variant="ghost" size="icon-xs" onClick={onRemoveHost} aria-label={`Remove ${host.alias}`}>
                  <Trash2 className="size-3" />
                </Button>
              </div>
            </div>
          )}
          <ManagedAccountsSection host={host?.alias} />
        </div>
      )}
    </div>
  );
}
