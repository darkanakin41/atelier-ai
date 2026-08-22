import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/atoms/StatusDot";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { parseError } from "@/lib/error";
import type { AccountMeta } from "@/lib/claudeAccounts";

export function AccountRow({
  account,
  onDelete,
  deleteError,
}: {
  account: AccountMeta;
  onDelete: () => void;
  deleteError?: unknown;
}) {
  const linked = !!account.email;

  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={linked ? "working" : "idle"} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
        <span className="truncate font-mono text-xs text-foreground">{account.label}</span>
        {linked ? (
          <>
            <span className="truncate font-mono text-micro text-foreground">{account.email}</span>
            {account.organizationName && (
              <span className="truncate font-mono text-micro text-muted-foreground">
                {account.organizationName}
              </span>
            )}
          </>
        ) : (
          <span className="font-mono text-micro text-subtle-foreground">Not linked yet</span>
        )}
        {deleteError != null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="w-fit font-mono text-micro text-destructive">
                Delete failed.
              </span>
            </TooltipTrigger>
            <TooltipContent>{parseError(deleteError)}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onDelete}
        aria-label={`Delete account ${account.label}`}
        className="text-subtle-foreground hover:text-destructive"
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
