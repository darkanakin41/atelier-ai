import { useEffect, useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/lib/useConfirm";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import { useWorkspaces } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";

const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

type Props = {
  workspaceId: string;
  remoteHost?: string;
  accountId?: string;
};

export function AccountPicker({ workspaceId, remoteHost, accountId }: Props) {
  const selectId = useId();
  const updateAccount = useWorkspaces((s) => s.updateAccount);
  const hostActiveAccount = useClaudeAccounts((s) => s.hostActiveAccount);
  const [accounts, setAccounts] = useState<AccountMeta[]>([]);
  const { confirm, confirmDialogJsx } = useConfirm();

  useEffect(() => {
    let cancelled = false;
    (remoteHost ? listRemoteAccounts(remoteHost) : listLocalAccounts())
      .then((accs) => { if (!cancelled) setAccounts(accs); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [remoteHost]);

  if (accounts.length === 0) return null;

  const handleChange = async (value: string) => {
    const targetId = value || undefined;
    const hostKey = hostKeyFor(remoteHost);
    const { workspaces, layouts } = useWorkspaces.getState();
    const proceed = await confirmAccountSwitchIfNeeded({
      hostKey,
      targetAccountId: targetId,
      hostActiveAccount,
      // Exclude this workspace: every session in it shares the workspace's single accountId, so there's no intra-workspace identity conflict to warn about — only other workspaces on the same host could be affected.
      hasLiveSessionsOnHost: hasLiveAgentSessionsOnHost(workspaces, layouts, hostKey, workspaceId),
      confirm,
    });
    if (!proceed) return;
    await updateAccount(workspaceId, targetId);
  };

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={selectId} className={LABEL_CLASS}>
        Claude account
      </Label>
      <select
        id={selectId}
        value={accountId ?? ""}
        onChange={(e) => void handleChange(e.target.value)}
        className="h-6 rounded border border-border/40 bg-transparent px-1.5 font-mono text-xs text-foreground"
      >
        <option value="">Host default</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
      {confirmDialogJsx}
    </div>
  );
}
