import { useEffect, useState } from "react";
import type { Session, Workspace } from "@atelier/shared";
import { backendClient } from "../lib/backendClient";

export function SessionList({
  workspace,
  onSelect,
  onBack,
}: {
  workspace: Workspace;
  onSelect: (session: Session) => void;
  onBack: () => void;
}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    backendClient
      .getSessions(workspace.id)
      .then((s) => {
        if (!cancelled) setSessions(s);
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
  }, [workspace.id]);

  const sorted = [...sessions].sort((a, b) => {
    const aLive = a.exitedAt === null ? 0 : 1;
    const bLive = b.exitedAt === null ? 0 : 1;
    return aLive - bLive;
  });

  return (
    <div className="flex flex-col gap-2 p-4">
      <button
        type="button"
        onClick={onBack}
        className="w-fit font-mono text-xs text-neutral-400 hover:text-neutral-200"
      >
        ← Workspaces
      </button>
      {loading && <p className="font-mono text-sm text-neutral-400">Loading sessions…</p>}
      {!loading && error && <p className="font-mono text-sm text-neutral-400">Failed to load sessions</p>}
      {!loading && !error && sorted.length === 0 && <p className="font-mono text-sm text-neutral-400">No sessions</p>}
      {!loading && !error && sorted.length > 0 && (
        <ul className="flex flex-col gap-1">
          {sorted.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onSelect(s)}
                className="flex w-full items-center gap-2 rounded px-3 py-2 text-left font-mono text-sm text-neutral-200 hover:bg-neutral-800"
              >
                <span className={s.exitedAt === null ? "text-emerald-400" : "text-neutral-500"}>
                  {s.exitedAt === null ? "● live" : "○ exited"}
                </span>
                {s.id}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
