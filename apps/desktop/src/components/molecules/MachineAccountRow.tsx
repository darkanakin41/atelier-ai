import { StatusDot } from "@/components/atoms/StatusDot";
import { accountDot, accountSummary, type MachineRow } from "@/lib/claudeAccount";

export function MachineAccountRow({ row }: { row: MachineRow }) {
  const pending = row.state === "pending" || !row.account;
  const account = row.account;

  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={pending || !account ? "idle" : accountDot(account.status)} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono text-[11px] text-foreground">{row.label}</span>
        {pending || !account ? (
          <span className="font-mono text-[9px] text-muted-foreground/40">Checking…</span>
        ) : account.status === "ok" ? (
          <>
            <span className="truncate font-mono text-[10px] text-foreground/80">{account.email}</span>
            {account.organizationName && (
              <span className="truncate font-mono text-[9px] text-muted-foreground/60">
                {account.organizationName}
              </span>
            )}
            {account.displayName && (
              <span className="truncate font-mono text-[9px] text-muted-foreground/40">
                {account.displayName}
              </span>
            )}
          </>
        ) : (
          <span
            title={account.error ?? undefined}
            className="truncate font-mono text-[9px] text-muted-foreground/50"
          >
            {accountSummary(account)}
          </span>
        )}
      </div>
    </div>
  );
}
