import { useCallback, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/atoms/Chip";
import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { AccountRow } from "@/components/molecules/AccountRow";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { AddAccountDialog } from "@/components/organisms/AddAccountDialog";
import { useConfirm } from "@/lib/useConfirm";
import {
  listLocalAccounts,
  listRemoteAccounts,
  deleteLocalAccount,
  deleteRemoteAccount,
  type AccountMeta,
} from "@/lib/claudeAccounts";
import { useAsyncList } from "@/lib/useAsyncList";
import { formatRelativeTime } from "@/lib/time";
import { hostKeyFor } from "@/lib/accountSwitchWarning";
import { useHasLiveAgentSessionsOnHost } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { parseError } from "@/lib/error";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// undefined host = this machine; otherwise an SSH host alias.
export function ManagedAccountsSection({ host }: { host?: string }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteErrors, setDeleteErrors] = useState<Record<string, unknown>>({});
  const { confirm, confirmDialogJsx } = useConfirm();
  const hostActiveAccount = useClaudeAccounts((s) => s.hostActiveAccount);

  const load = useCallback(() => (host ? listRemoteAccounts(host) : listLocalAccounts()), [host]);
  const { data: accounts, status, error, reload } = useAsyncList<AccountMeta>(load);

  const hostKey = hostKeyFor(host);
  const activeId = hostActiveAccount[hostKey];
  // A single boolean derived selector instead of the raw layouts tree (#493) —
  // an unrelated session's field ticking (liveCwd, shellReady, …) no longer
  // re-renders this section; only this host's live-agent-session state flipping does.
  const hasLiveSessions = useHasLiveAgentSessionsOnHost(hostKey);
  const showSharedIdentityNote = accounts.length > 1 && hasLiveSessions;

  const handleDelete = async (id: string) => {
    const ok = await confirm({
      title: "Delete this account?",
      description:
        "Atelier deletes its saved copy of this login. Sessions using it will fall back to whatever account is currently active on this machine.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;

    setDeleteErrors((prev) => {
      const { [id]: _removed, ...rest } = prev;
      return rest;
    });
    try {
      if (host) await deleteRemoteAccount(host, id);
      else await deleteLocalAccount(id);
      reload();
    } catch (e) {
      setDeleteErrors((prev) => ({ ...prev, [id]: e }));
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Eyebrow tone="field">Saved logins Atelier can swap in</Eyebrow>
      {showSharedIdentityNote && (
        <p className="rounded border border-signal-amber/30 bg-signal-amber-glow px-2 py-1.5 font-mono text-micro text-signal-amber">
          Sessions on this machine share one login. Launching a workspace with a different account will switch it
          for all of them.
        </p>
      )}
      <div className="flex flex-col gap-1">
        {status === "loading" ? (
          <AsyncStatusIndicator status="loading" />
        ) : status === "error" ? (
          <AsyncStatusIndicator status="error" error={error} onRetry={reload} />
        ) : (
          accounts.map((a) => (
            <AccountRow
              key={a.id}
              label={a.label}
              dot={a.email ? { tone: "primary" } : { status: "idle" }}
              lines={a.email ? [a.email, a.organizationName].filter((v): v is string => !!v) : undefined}
              placeholder={a.email ? undefined : "Not linked yet"}
              badge={a.id === activeId ? <Chip tone="success">ACTIVE</Chip> : undefined}
              footnote={
                <>
                  <span className="font-mono text-micro text-subtle-foreground">
                    Last used {formatRelativeTime(new Date(a.createdAt).getTime())}
                  </span>
                  {deleteErrors[a.id] != null && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <FocusableTooltipTarget className="w-fit font-mono text-micro text-destructive">
                          Delete failed.
                        </FocusableTooltipTarget>
                      </TooltipTrigger>
                      <TooltipContent>{parseError(deleteErrors[a.id])}</TooltipContent>
                    </Tooltip>
                  )}
                </>
              }
              trailing={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void handleDelete(a.id)}
                  aria-label={`Delete account ${a.label}`}
                  className="text-subtle-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </Button>
              }
            />
          ))
        )}
      </div>
      <Button variant="ghost" size="xs" onClick={() => setDialogOpen(true)} className="self-start">
        <Plus className="size-3" /> Add account
      </Button>
      <AddAccountDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        host={host}
        onAccountAdded={() => reload()}
      />
      {confirmDialogJsx}
    </div>
  );
}
