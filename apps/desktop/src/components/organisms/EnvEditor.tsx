import { useState, useEffect } from "react";
import { Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/atoms/EmptyState";

type Entry = { id: string; key: string; value: string };

type Props = {
  env: Record<string, string>;
  onUpdate: (env: Record<string, string>) => void;
};

export function EnvEditor({ env, onUpdate }: Props) {
  const [entries, setEntries] = useState<Entry[]>(() =>
    Object.entries(env).map(([key, value]) => ({ id: crypto.randomUUID(), key, value })),
  );

  // Sync when env prop changes externally (workspace switch)
  useEffect(() => {
    setEntries(
      Object.entries(env).map(([key, value]) => ({ id: crypto.randomUUID(), key, value })),
    );
  }, [env]);

  function commit(updated: Entry[]) {
    const record: Record<string, string> = {};
    for (const e of updated) {
      if (e.key.trim()) record[e.key.trim()] = e.value;
    }
    onUpdate(record);
  }

  function updateEntry(id: string, field: "key" | "value", val: string) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, [field]: val } : e)));
  }

  function blurEntry(updated: Entry[]) {
    // Remove blank-key rows, then commit
    const cleaned = updated.filter((e) => e.key.trim() || e.value.trim());
    setEntries(cleaned);
    commit(cleaned);
  }

  function addEntry() {
    setEntries((prev) => [...prev, { id: crypto.randomUUID(), key: "", value: "" }]);
  }

  function removeEntry(id: string) {
    const next = entries.filter((e) => e.id !== id);
    setEntries(next);
    commit(next);
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <EmptyState message="No variables set." className="px-4 py-3" />
        ) : (
          <div className="flex flex-col gap-0.5 px-2 pt-2">
            {entries.map((entry) => (
              <div key={entry.id} className="flex items-center gap-1">
                <input
                  aria-label="Variable name"
                  value={entry.key}
                  onChange={(e) => updateEntry(entry.id, "key", e.target.value)}
                  onBlur={() => blurEntry(entries)}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  placeholder="KEY"
                  className={cn(
                    "w-24 shrink-0 rounded border border-border bg-muted/20 px-1.5 py-1",
                    "font-mono text-[10px] text-foreground outline-none",
                    "placeholder:text-muted-foreground/30 focus:border-border/80",
                  )}
                />
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground/30">=</span>
                <input
                  aria-label="Variable value"
                  value={entry.value}
                  onChange={(e) => updateEntry(entry.id, "value", e.target.value)}
                  onBlur={() => blurEntry(entries)}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  placeholder="value"
                  className={cn(
                    "min-w-0 flex-1 rounded border border-border bg-muted/20 px-1.5 py-1",
                    "font-mono text-[10px] text-foreground outline-none",
                    "placeholder:text-muted-foreground/30 focus:border-border/80",
                  )}
                />
                <button
                  type="button"
                  onClick={() => removeEntry(entry.id)}
                  className="shrink-0 rounded p-0.5 text-muted-foreground/30 transition-colors hover:bg-destructive/15 hover:text-destructive/60"
                  title="Remove"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border px-2 py-2">
        <button
          type="button"
          onClick={addEntry}
          className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 font-mono text-[10px] text-muted-foreground/50 transition-colors hover:bg-muted/30 hover:text-foreground"
        >
          <Plus className="size-3" />
          Add variable
        </button>
      </div>
    </div>
  );
}
