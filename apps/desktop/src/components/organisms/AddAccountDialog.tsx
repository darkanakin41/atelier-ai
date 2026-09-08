import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Terminal } from "@/components/Terminal";
import { buildCommand } from "@/lib/agents";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { remoteStatusFilePath } from "@/lib/statusFile";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import {
  createLocalAccount,
  createRemoteAccount,
  deleteLocalAccount,
  deleteRemoteAccount,
  listLocalAccounts,
  listRemoteAccounts,
  snapshotLocalAccount,
  snapshotRemoteAccount,
  type AccountMeta,
} from "@/lib/claudeAccounts";

const POLL_INTERVAL_MS = 1500;
const MAX_LABEL_LENGTH = 40;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** undefined = this machine; otherwise an SSH host alias. */
  host?: string;
  onAccountAdded: (account: AccountMeta) => void;
};

export function AddAccountDialog({ open, onOpenChange, host, onAccountAdded }: Props) {
  const labelId = useId();
  const [label, setLabel] = useState("");
  const [step, setStep] = useState<"label" | "login">("label");
  const [accountId, setAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingLabels, setExistingLabels] = useState<string[]>([]);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Holds the id `finish()` is currently awaiting a snapshot for, so a settling
  // call can tell whether it's still the live attempt or one the dialog has
  // since moved on from (closed, reopened, or started a fresh attempt).
  const runningIdRef = useRef<string | null>(null);
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const hostRef = useRef(host);
  hostRef.current = host;
  const labelInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Dialog stays mounted (and `step` resets to "label") across
    // open/close, so `open` — not just `step` — has to gate this: without
    // it, reopening never re-triggers the effect since step was already
    // "label" from the previous close.
    if (open && step === "label") labelInputRef.current?.focus();
  }, [open, step]);

  function discardAccount(id: string, discardHost: string | undefined, silent = false) {
    void (discardHost ? deleteRemoteAccount(discardHost, id) : deleteLocalAccount(id)).catch((err) => {
      console.warn("[add-account-discard]", err);
      if (!silent) toast.error("Couldn't clean up an abandoned account — it may reappear as unlinked.");
    });
  }

  /** If the dialog has moved on from this attempt since it started, discard `id` and return true. */
  function discardIfStale(id: string) {
    if (accountIdRef.current === id) return false;
    discardAccount(id, host);
    return true;
  }

  useEffect(() => {
    if (!open) {
      if (accountId && runningIdRef.current !== accountId) {
        discardAccount(accountId, host);
      }
      setLabel("");
      setStep("label");
      setAccountId(null);
      setError(null);
      setBusy(false);
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [open, accountId, host]);

  useEffect(() => {
    if (!open) return;
    (host ? listRemoteAccounts(host) : listLocalAccounts())
      .then((accs) => setExistingLabels(accs.map((a) => a.label)))
      .catch(() => setExistingLabels([]));
  }, [open, host]);

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (accountIdRef.current && runningIdRef.current !== accountIdRef.current) {
      discardAccount(accountIdRef.current, hostRef.current);
    }
    // Mark no account as live so a finish() still in flight discards on settling
    // instead of reading this torn-down instance as its still-current attempt.
    accountIdRef.current = null;
  }, []);

  async function finish(id: string) {
    if (runningIdRef.current === id) return;
    if (discardIfStale(id)) return;
    runningIdRef.current = id;
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setBusy(true);
    setError(null);

    let meta: AccountMeta;
    try {
      meta = host ? await snapshotRemoteAccount(host, id) : await snapshotLocalAccount(id);
    } catch (err) {
      if (discardIfStale(id)) return;
      setBusy(false);
      // Only clear the guard on a real (non-stale) failure, so the user can retry.
      // A successful finish leaves it set, so a later close doesn't re-discard the
      // now-promoted account.
      runningIdRef.current = null;
      setError(err instanceof Error ? err.message : String(err));
      return;
    }

    if (discardIfStale(id)) return;
    setBusy(false);
    onAccountAdded(meta);
    onOpenChange(false);
  }

  async function startLogin() {
    const trimmed = label.trim();
    if (!trimmed || existingLabels.some((l) => l.toLowerCase() === trimmed.toLowerCase())) return;
    setBusy(true);
    setError(null);
    try {
      const id = crypto.randomUUID();
      const before = host ? await readRemoteAccount(host) : await readLocalAccount();
      const beforeEmail = before.status === "ok" ? before.email : null;
      try {
        if (host) await createRemoteAccount(host, id, trimmed);
        else await createLocalAccount(id, trimmed);
      } catch (err) {
        // The backend may have partially written the account before failing
        // (e.g. a dropped SSH connection mid-command) — clean up either way.
        // Silent: the create error below is already shown, and cleanup commonly
        // fails too (same broken connection) without anything having been written.
        discardAccount(id, host, true);
        throw err;
      }
      setAccountId(id);
      setStep("login");
      pollRef.current = setInterval(() => {
        void (host ? readRemoteAccount(host) : readLocalAccount()).then((acc) => {
          if (acc.status === "ok" && acc.email && acc.email !== beforeEmail) void finish(id);
        });
      }, POLL_INTERVAL_MS);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const cmd = accountId ? buildCommand("claude", ".", host) : null;
  const ptyId = accountId ? `add-account:${accountId}` : "";
  const trimmedLabel = label.trim();
  const isDuplicateLabel = existingLabels.some((l) => l.toLowerCase() === trimmedLabel.toLowerCase());
  const labelError = isDuplicateLabel ? `An account named "${trimmedLabel}" already exists.` : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Add Claude account
          </DialogTitle>
          <p className="font-mono text-micro text-muted-foreground">
            {step === "label" ? (
              <>
                Atelier saves a copy of this login and swaps it in when a workspace selects it. Your skills, MCP
                servers, and other <code>~/.claude</code> settings stay shared across all accounts on this machine.
              </>
            ) : (
              "Complete the login below, then Atelier will detect it automatically."
            )}
          </p>
        </DialogHeader>

        {step === "label" ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Eyebrow as={Label} htmlFor={labelId} tone="field">
                Label
              </Eyebrow>
              <Input
                id={labelId}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Work"
                className="font-mono text-xs"
                ref={labelInputRef}
                maxLength={MAX_LABEL_LENGTH}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && trimmedLabel && !isDuplicateLabel && !busy) void startLogin();
                }}
              />
              {labelError && <p className="font-mono text-micro text-destructive">{labelError}</p>}
            </div>
            {error && <p className="font-mono text-micro text-destructive">{error}</p>}
            <Button onClick={() => void startLogin()} disabled={!trimmedLabel || isDuplicateLabel || busy}>
              {busy ? "Starting…" : "Continue to login"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="h-72 overflow-hidden rounded-md border border-border/40 bg-background p-0.5">
              {cmd && (
                <Terminal
                  sessionId={ptyId}
                  ptyId={ptyId}
                  kind="agent"
                  command={cmd.command}
                  args={cmd.args}
                  cwd={cmd.cwd}
                  agentId="claude"
                  remoteHost={host}
                  statusPath={host ? remoteStatusFilePath(ptyId) : undefined}
                  visible={open}
                />
              )}
            </div>
            {error && <p className="font-mono text-micro text-destructive">{error}</p>}
            <Button onClick={() => accountId && void finish(accountId)} disabled={busy}>
              {busy ? "Checking…" : "I've finished logging in"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
