import { StatusDot } from "@/components/atoms/StatusDot";
import { accountDot, accountSummary, type MachineRow } from "@/lib/claudeAccount";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function MachineAccountRow({ row }: { row: MachineRow }) {
  const pending = row.state === "pending" || !row.account;
  const account = row.account;

  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={pending || !account ? "idle" : accountDot(account.status)} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5 leading-tight">
        <span className="truncate font-mono text-xs text-foreground">{row.label}</span>
        {pending || !account ? (
          <span className="font-mono text-micro text-subtle-foreground">Checking…</span>
        ) : account.status === "ok" ? (
          <>
            <span className="truncate font-mono text-micro text-foreground">{account.email}</span>
            {account.organizationName && (
              <span className="truncate font-mono text-micro text-muted-foreground">
                {account.organizationName}
              </span>
            )}
            {account.displayName && (
              <span className="truncate font-mono text-micro text-subtle-foreground">
                {account.displayName}
              </span>
            )}
          </>
        ) : account.error ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="truncate font-mono text-micro text-subtle-foreground">
                {accountSummary(account)}
              </span>
            </TooltipTrigger>
            <TooltipContent>{account.error}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="truncate font-mono text-micro text-subtle-foreground">{accountSummary(account)}</span>
        )}
      </div>
    </div>
  );
}
