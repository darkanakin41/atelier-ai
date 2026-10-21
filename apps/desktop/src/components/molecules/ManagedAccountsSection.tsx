import { useCallback, useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { AccountRow } from "@/components/molecules/AccountRow";
import { useConfirm } from "@/lib/useConfirm";
import { readLocalAccount, readRemoteAccount, type ClaudeAccount } from "@/lib/claudeAccount";
import { configDirError, hostKeyFor } from "@/lib/claudeProfiles";
import { useAsyncList } from "@/lib/useAsyncList";
import { useClaudeAccounts, useHostProfiles } from "@/store/claudeAccounts";

// undefined host = this machine; otherwise an SSH host alias.
export function ManagedAccountsSection({ host }: { host?: string }) {
  const baseId = useId();
  const hostKey = hostKeyFor(host);
  const profiles = useHostProfiles(host);
  const addProfile = useClaudeAccounts((s) => s.addProfile);
  const removeProfile = useClaudeAccounts((s) => s.removeProfile);
  const { confirm, confirmDialogJsx } = useConfirm();
  const [label, setLabel] = useState("");
  const [configDir, setConfigDir] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // One identity read per account, index-aligned with `profiles`; a failed read
  // is null so one unreachable config dir doesn't blank the others.
  const readIdentities = useCallback(
    () =>
      Promise.all(
        profiles.map((p) =>
          (host ? readRemoteAccount(host, p.configDir) : readLocalAccount(p.configDir)).catch(
            (): ClaudeAccount | null => null,
          ),
        ),
      ),
    [host, profiles],
  );
  const { data: identities, status } = useAsyncList(readIdentities, { deps: [readIdentities] });

  const dirError = configDirError(configDir, !!host);
  const labelError = label.trim() ? null : "Name the account";

  const handleAdd = async () => {
    setSubmitted(true);
    if (dirError || labelError) return;
    await addProfile(hostKey, label.trim(), configDir.trim());
    setLabel("");
    setConfigDir("");
    setSubmitted(false);
  };

  const handleRemove = async (id: string, name: string) => {
    const ok = await confirm({
      title: `Remove ${name}?`,
      description:
        "Atelier forgets this account. Its folder and login stay on disk. Sessions that used it launch on the host default account from now on.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) await removeProfile(hostKey, id);
  };

  const labelId = `${baseId}-label`;
  const dirId = `${baseId}-dir`;

  return (
    <div className="flex flex-col gap-1.5">
      <Eyebrow tone="field">Claude accounts</Eyebrow>
      <p className="font-mono text-xs text-subtle-foreground">
        Each account is a Claude config folder, passed to its sessions as CLAUDE_CONFIG_DIR. Sessions on different
        accounts run side by side. To sign in, launch a session with the account.
      </p>
      <div className="flex flex-col gap-1">
        {profiles.map((p, i) => {
          const identity = status === "ready" ? identities[i] : undefined;
          const email = identity?.status === "ok" ? identity.email : null;
          return (
            <AccountRow
              key={p.id}
              label={p.label}
              dot={email ? { tone: "primary" } : { status: "idle" }}
              lines={[...(email ? [email] : []), p.configDir]}
              footnote={
                !email && status === "ready" ? (
                  <span className="font-mono text-xs text-subtle-foreground">Not signed in yet</span>
                ) : undefined
              }
              trailing={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void handleRemove(p.id, p.label)}
                  aria-label={`Remove account ${p.label}`}
                  className="text-subtle-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </Button>
              }
            />
          );
        })}
      </div>
      <div className="flex flex-col gap-1">
        <Input
          id={labelId}
          aria-label="Account name"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Name, e.g. Work"
          className="font-mono text-xs"
        />
        <Input
          id={dirId}
          aria-label="Account config folder"
          value={configDir}
          onChange={(e) => setConfigDir(e.target.value)}
          placeholder={host ? "/home/you/.claude-work" : "C:\\Users\\you\\.claude-work"}
          className="font-mono text-xs"
        />
        {submitted && (labelError || dirError) && (
          <p role="alert" className="font-mono text-xs text-destructive">
            {labelError ?? dirError}
          </p>
        )}
        <Button variant="ghost" size="xs" onClick={() => void handleAdd()} className="self-start">
          <Plus className="size-3" /> Add account
        </Button>
      </div>
      {confirmDialogJsx}
    </div>
  );
}
