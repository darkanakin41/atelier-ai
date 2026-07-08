import { useEffect, useState } from "react";
import type { Workspace } from "@atelier/shared";
import { backendClient } from "../lib/backendClient";

export function WorkspaceList({ onSelect }: { onSelect: (workspace: Workspace) => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    backendClient
      .getWorkspaces()
      .then((w) => {
        if (!cancelled) setWorkspaces(w);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) return <p className="p-4 font-mono text-sm text-neutral-400">Loading workspaces…</p>;
  if (error) return <p className="p-4 font-mono text-sm text-neutral-400">Failed to load workspaces</p>;
  if (workspaces.length === 0) return <p className="p-4 font-mono text-sm text-neutral-400">No workspaces</p>;

  return (
    <ul className="flex flex-col gap-1 p-4">
      {workspaces.map((w) => (
        <li key={w.id}>
          <button
            type="button"
            onClick={() => onSelect(w)}
            className="w-full rounded px-3 py-2 text-left font-mono text-sm text-neutral-200 hover:bg-neutral-800"
          >
            {w.name}
          </button>
        </li>
      ))}
    </ul>
  );
}
