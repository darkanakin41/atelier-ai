import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CONSOLE_HEADER_LABEL } from "@/lib/consoleStyles";
import { useConfirm } from "@/lib/useConfirm";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import { useWorkspaces } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";

const LABEL_CLASS = cn(CONSOLE_HEADER_LABEL, "font-mono");

// Radix Select.Item forbids an empty string value, so "no account selected"
// (host default) needs a sentinel distinct from any real account id.
const HOST_DEFAULT = "__host_default__";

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
    const targetId = value === HOST_DEFAULT ? undefined : value;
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
      <Select value={accountId ?? HOST_DEFAULT} onValueChange={(v) => void handleChange(v)}>
        <SelectTrigger id={selectId} size="sm" className="w-full font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={HOST_DEFAULT}>Host default</SelectItem>
          {accounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {confirmDialogJsx}
    </div>
  );
}
