import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { applyGitStash, createGitStash, dropGitStash, listGitStashes, type GitStashInfo } from "@/lib/gitStash";
import { useConfirm } from "@/lib/useConfirm";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a successful create, apply, or drop, so a parent showing dirty/stash counts elsewhere can refresh it. */
  onChanged?: () => void;
};

export function GitStashList({ folder, remoteHost, onChanged }: Props) {
  const [stashes, setStashes] = useState<GitStashInfo[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [message, setMessage] = useState("");
  const [creating, setCreating] = useState(false);
  // A single flag, not per-row state: a stash's index shifts as other
  // stashes are pushed/dropped, so a stale index from a second click while
  // the post-mutation refresh is still in flight could act on the wrong
  // entry. Blocking every row until the refresh lands keeps each click
  // acting on a list it just fetched.
  const [busy, setBusy] = useState(false);
  const { confirm, confirmDialogJsx } = useConfirm();
  const messageInputId = useId();

  // Only the latest load may land, so one from a since-switched folder can't.
  const requestIdRef = useRef(0);
  const loadStashes = useCallback(() => {
    const requestId = ++requestIdRef.current;
    const settle = (result: GitStashInfo[] | null, error: unknown) => {
      if (requestIdRef.current !== requestId) return;
      setStashes(result);
      setLoadError(error);
    };
    return listGitStashes(folder, remoteHost).then(
      (result) => settle(result, null),
      (e) => settle(null, e),
    );
  }, [folder, remoteHost]);

  useEffect(() => {
    setStashes(null);
    setLoadError(null);
    void loadStashes();
  }, [loadStashes]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await createGitStash(folder, message.trim() || undefined, remoteHost);
      setMessage("");
      loadStashes();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCreating(false);
    }
  };

  const handleApply = async (stash: GitStashInfo) => {
    if (busy) return;
    setBusy(true);
    try {
      await applyGitStash(folder, stash.index, remoteHost);
      await loadStashes();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = async (stash: GitStashInfo) => {
    if (busy) return;
    const ok = await confirm({
      title: "Drop stash?",
      description: stash.message,
      confirmLabel: "Drop",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await dropGitStash(folder, stash.index, remoteHost);
      await loadStashes();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {loadError !== null ? (
        <AsyncStatusIndicator status="error" error={loadError} onRetry={() => void loadStashes()} className="p-0" />
      ) : stashes === null ? (
        <AsyncStatusIndicator status="loading" className="p-0" />
      ) : stashes.length === 0 ? (
        <p className="font-mono text-xs text-subtle-foreground">Nothing here yet.</p>
      ) : (
        <ul className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
          {stashes.map((stash) => (
            <li key={stash.index} className="flex items-center justify-between gap-2 px-1 py-0.5">
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-mono text-xs text-foreground">{stash.message}</span>
                <span className="truncate font-mono text-xs text-subtle-foreground">stash@{`{${stash.index}}`}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={() => handleApply(stash)}>
                  Apply
                </Button>
                <Button type="button" variant="destructive" size="xs" disabled={busy} onClick={() => handleDrop(stash)}>
                  Drop
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={handleCreate} className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-1">
          <Label htmlFor={messageInputId} className="font-mono text-xs text-subtle-foreground">
            Message (optional)
          </Label>
          <Input
            id={messageInputId}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="What's this stash for?"
          />
        </div>
        <Button type="submit" size="sm" disabled={creating}>
          Stash changes
        </Button>
      </form>
      {confirmDialogJsx}
    </div>
  );
}
