import { useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Terminal } from "@/components/Terminal";
import { buildCommand } from "@/lib/agents";
import { remoteStatusFilePath } from "@/lib/statusFile";
import { readLocalAccount, readRemoteAccount } from "@/lib/claudeAccount";
import {
  createLocalAccount,
  createRemoteAccount,
  snapshotLocalAccount,
  snapshotRemoteAccount,
  type AccountMeta,
} from "@/lib/claudeAccounts";

const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";
const POLL_INTERVAL_MS = 1500;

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
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const finishingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setLabel("");
      setStep("label");
      setAccountId(null);
      setError(null);
      setBusy(false);
      finishingRef.current = false;
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [open]);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  async function finish(id: string) {
    if (finishingRef.current) return;
    finishingRef.current = true;
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setBusy(true);
    setError(null);
    try {
      const meta = host ? await snapshotRemoteAccount(host, id) : await snapshotLocalAccount(id);
      onAccountAdded(meta);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      finishingRef.current = false;
    } finally {
      setBusy(false);
    }
  }

  async function startLogin() {
    const trimmed = label.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const id = crypto.randomUUID();
      const before = host ? await readRemoteAccount(host) : await readLocalAccount();
      const beforeEmail = before.status === "ok" ? before.email : null;
      if (host) await createRemoteAccount(host, id, trimmed);
      else await createLocalAccount(id, trimmed);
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Add Claude account
          </DialogTitle>
          <p className="font-mono text-[10px] text-muted-foreground">
            {step === "label"
              ? "This account's identity is snapshotted into Atelier and swapped into place for launches that select it — skills, MCP servers, and other user-level config stay shared across accounts on this machine."
              : "Complete the login below, then Atelier will detect it automatically."}
          </p>
        </DialogHeader>

        {step === "label" ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={labelId} className={LABEL_CLASS}>
                Label
              </Label>
              <Input
                id={labelId}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Work"
                className="font-mono text-xs"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter" && label.trim() && !busy) void startLogin();
                }}
              />
            </div>
            {error && <p className="font-mono text-[10px] text-destructive">{error}</p>}
            <Button onClick={() => void startLogin()} disabled={!label.trim() || busy}>
              {busy ? "Starting…" : "Continue to login"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="h-72 overflow-hidden rounded border border-border/40 bg-[#050811] p-0.5">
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
            {error && <p className="font-mono text-[10px] text-destructive">{error}</p>}
            <Button onClick={() => accountId && void finish(accountId)} disabled={busy}>
              {busy ? "Checking…" : "Done — I've logged in"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
