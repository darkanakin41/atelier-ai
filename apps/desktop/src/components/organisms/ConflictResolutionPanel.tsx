import { useEffect, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { listGitConflicts, resolveGitConflictHunk, type ConflictFile, type ConflictSide } from "@/lib/gitConflicts";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { ConflictHunkRow } from "@/components/molecules/ConflictHunkRow";
import { Button } from "@/components/ui/button";

/**
 * Shared, caller-agnostic pick-a-side conflict resolution UI. Any git
 * operation that can leave the working tree/index with real conflicts
 * (merge, pull, rebase, cherry-pick) can point this at the same
 * folder/remoteHost once it's landed those conflicts — the component knows
 * nothing about which operation produced them.
 *
 * Scope is pick-a-side per hunk, not a 3-way merge editor: a conflict this
 * model can't represent (binary, or a delete/modify conflict with no ours/
 * theirs *content* to choose between) is reported inline with `reason` and
 * left for the user to resolve from a terminal — `onAbort`, when given, lets
 * the caller offer aborting the underlying operation instead of forcing a
 * resolution the UI can't represent.
 */
type Props = {
  folder: string;
  remoteHost?: string;
  /** Fires once every conflict has been resolved (no unresolvable files remain either), so the caller can proceed. */
  onResolved?: () => void;
  /** Fires when the user asks to abort instead — the caller performs the actual abort (merge/rebase/cherry-pick --abort); this component has no operation-specific abort logic of its own. */
  onAbort?: () => void;
};

export function ConflictResolutionPanel({ folder, remoteHost, onResolved, onAbort }: Props) {
  const [files, setFiles] = useState<ConflictFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [busy, setBusy] = useState(false);

  // Does NOT swallow errors: a failed re-fetch after applying a hunk must not
  // be mistaken for "no conflicts left" (which would wrongly fire onResolved
  // while conflicts still exist).
  const load = () => listGitConflicts(folder, remoteHost).then(setFiles);

  useEffect(() => {
    setLoading(true);
    setFiles([]);
    setLoadError(null);
    load()
      .catch(setLoadError)
      .finally(() => setLoading(false));
    // load intentionally omitted: it's redefined every render but only
    // depends on folder/remoteHost, which are already deps here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, remoteHost, reloadToken]);

  useEffect(() => {
    // Fires as soon as a load reports zero conflicts — including the very
    // first load, so a caller that opens this panel after an operation that
    // turned out not to land any real conflicts (e.g. a clean merge) still
    // gets told there's nothing to resolve, rather than being left stuck.
    if (!loading && loadError === null && files.length === 0) onResolved?.();
  }, [files, loading, loadError, onResolved]);

  const handlePick = async (path: string, hunkId: string, side: ConflictSide) => {
    if (busy) return;
    setBusy(true);
    try {
      await resolveGitConflictHunk(folder, path, hunkId, side, remoteHost);
      await load();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;

  if (loadError !== null) {
    return <AsyncStatusIndicator status="error" error={loadError} onRetry={() => setReloadToken((t) => t + 1)} subject="conflicts" className="p-0" />;
  }

  const unresolvable = files.filter((f) => !f.resolvable);
  const resolvable = files.filter((f) => f.resolvable);

  if (files.length === 0) {
    return <p className="font-mono text-xs text-subtle-foreground">No conflicts to resolve.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {unresolvable.length > 0 && (
        <div className="flex flex-col gap-2 rounded border border-signal-amber/30 bg-signal-amber-glow p-2">
          <p className="font-mono text-xs text-foreground">
            {unresolvable.length} file{unresolvable.length === 1 ? "" : "s"} can't be resolved here:
          </p>
          <ul className="flex flex-col gap-1.5">
            {unresolvable.map((file) => (
              <li key={file.path} className="flex flex-col gap-0.5">
                <span className="truncate font-mono text-xs text-foreground">{file.path}</span>
                <span className="font-mono text-xs text-subtle-foreground">{file.reason}</span>
              </li>
            ))}
          </ul>
          {onAbort && (
            <Button type="button" variant="destructive" size="xs" onClick={onAbort} className="self-start">
              Abort
            </Button>
          )}
        </div>
      )}
      {resolvable.map((file) => (
        <div key={file.path} className="flex flex-col gap-1.5">
          <span className="truncate font-mono text-xs font-semibold text-foreground">{file.path}</span>
          {file.hunks.map((hunk) => (
            <ConflictHunkRow key={hunk.id} hunk={hunk} disabled={busy} onPick={(side) => handlePick(file.path, hunk.id, side)} />
          ))}
        </div>
      ))}
    </div>
  );
}
