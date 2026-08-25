import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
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
  return (
    <div className="flex items-start gap-2 rounded-md px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={account.email ? "working" : "idle"} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
        <TruncatedText value={account.label} className="font-mono text-xs text-foreground" />
        {account.email ? (
          <>
            <TruncatedText value={account.email} className="font-mono text-micro text-foreground" />
            {account.organizationName && (
              <TruncatedText
                value={account.organizationName}
                className="font-mono text-micro text-muted-foreground"
              />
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
