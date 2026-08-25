import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { useSshHosts } from "@/store/sshHosts";
import type { SshHost } from "@/lib/agents";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ImportSshHostsDialog({ open, onOpenChange }: Props) {
  const importHosts = useSshHosts((s) => s.importHosts);
  const [candidates, setCandidates] = useState<SshHost[]>([]);
  const [totalHostsFound, setTotalHostsFound] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [errorDismissed, setErrorDismissed] = useState(false);

  function load() {
    setStatus("loading");
    setErrorDismissed(false);
    const registeredAliases = useSshHosts.getState().hosts.map((h) => h.alias);
    invoke<SshHost[]>("read_ssh_hosts")
      .then((hosts) => {
        setTotalHostsFound(hosts.length);
        setCandidates(hosts.filter((h) => !registeredAliases.includes(h.alias)));
        setSelected(new Set());
        setStatus("ready");
      })
      .catch(() => setStatus("error"));
  }

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function toggle(alias: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  }

  async function submit() {
    const toImport = candidates.filter((h) => selected.has(h.alias));
    if (toImport.length === 0) return;
    await importHosts(toImport);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Import from SSH config
          </DialogTitle>
        </DialogHeader>

        {status === "loading" && (
          <div className="flex justify-center py-4">
            <LoadingSpinner className="size-4" />
          </div>
        )}
        {status === "error" && !errorDismissed && (
          <div className="flex flex-col gap-2">
            <ErrorBanner
              message="No ~/.ssh/config found, or it couldn't be read."
              onDismiss={() => setErrorDismissed(true)}
            />
            <Button variant="outline" size="sm" onClick={load}>
              Try again
            </Button>
          </div>
        )}
        {status === "ready" && candidates.length === 0 && (
          <p className="font-mono text-micro text-subtle-foreground">
            {totalHostsFound === 0
              ? "~/.ssh/config has no hosts."
              : "Every host in ~/.ssh/config is already registered."}
          </p>
        )}
        {status === "ready" && candidates.length > 0 && (
          <div className="flex flex-col gap-2">
            {candidates.map((h) => (
              <label key={h.alias} className="flex items-center gap-2 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={selected.has(h.alias)}
                  onChange={() => toggle(h.alias)}
                  aria-label={`Import ${h.alias}`}
                />
                <span>{h.alias}</span>
                {h.hostname && <span className="text-muted-foreground">({h.hostname})</span>}
              </label>
            ))}
            <Button onClick={() => void submit()} disabled={selected.size === 0}>
              Import selected
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
