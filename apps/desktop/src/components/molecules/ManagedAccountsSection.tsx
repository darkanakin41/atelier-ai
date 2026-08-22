import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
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

// undefined host = this machine; otherwise an SSH host alias.
export function ManagedAccountsSection({ host }: { host?: string }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteErrors, setDeleteErrors] = useState<Record<string, unknown>>({});
  const { confirm, confirmDialogJsx } = useConfirm();

  const load = useCallback(() => (host ? listRemoteAccounts(host) : listLocalAccounts()), [host]);
  const { data: accounts, status, error, reload } = useAsyncList<AccountMeta>(load);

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
    <div className="ml-5 flex flex-col gap-1 border-l border-border/20 pl-2">
      {status === "loading" ? (
        <AsyncStatusIndicator status="loading" />
      ) : status === "error" ? (
        <AsyncStatusIndicator status="error" error={error} />
      ) : (
        accounts.map((a) => (
          <AccountRow
            key={a.id}
            account={a}
            onDelete={() => void handleDelete(a.id)}
            deleteError={deleteErrors[a.id]}
          />
        ))
      )}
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
