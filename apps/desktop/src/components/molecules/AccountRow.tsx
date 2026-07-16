import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/atoms/StatusDot";
import type { AccountMeta } from "@/lib/claudeAccounts";

export function AccountRow({ account, onDelete }: { account: AccountMeta; onDelete: () => void }) {
  const linked = !!account.email;

  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={linked ? "working" : "idle"} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-mono text-[11px] text-foreground">{account.label}</span>
        {linked ? (
          <>
            <span className="truncate font-mono text-[10px] text-foreground/80">{account.email}</span>
            {account.organizationName && (
              <span className="truncate font-mono text-[9px] text-muted-foreground/60">
                {account.organizationName}
              </span>
            )}
          </>
        ) : (
          <span className="font-mono text-[9px] text-muted-foreground/50">Not linked yet</span>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onDelete}
        aria-label={`Delete account ${account.label}`}
        className="text-muted-foreground/50 hover:text-destructive"
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
