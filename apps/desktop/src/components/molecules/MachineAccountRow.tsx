import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { accountDot, accountSummary, type MachineRow } from "@/lib/claudeAccount";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function MachineAccountRow({ row }: { row: MachineRow }) {
  const pending = row.state === "pending" || !row.account;
  const account = row.account;

  return (
    <div className="flex items-start gap-2 rounded-md px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={pending || !account ? "idle" : accountDot(account.status)} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5 leading-tight">
        <TruncatedText value={row.label} className="font-mono text-xs text-foreground" />
        {pending || !account ? (
          <span className="font-mono text-micro text-subtle-foreground">Checking…</span>
        ) : account.status === "ok" ? (
          <>
            {account.email && (
              <TruncatedText value={account.email} className="font-mono text-micro text-foreground" />
            )}
            {account.organizationName && (
              <TruncatedText
                value={account.organizationName}
                className="font-mono text-micro text-muted-foreground"
              />
            )}
            {account.displayName && (
              <TruncatedText
                value={account.displayName}
                className="font-mono text-micro text-subtle-foreground"
              />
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
          <TruncatedText value={accountSummary(account)} className="font-mono text-micro text-subtle-foreground" />
        )}
      </div>
    </div>
  );
}
