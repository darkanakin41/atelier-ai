import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShortcutList } from "@/components/organisms/ShortcutList";
import { filterShortcutGroups, shortcutsByScope } from "@/lib/shortcuts";

const GROUPS = shortcutsByScope();

type Props = {
  open: boolean;
  onClose: () => void;
};

export function ShortcutsModal({ open, onClose }: Props) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => filterShortcutGroups(GROUPS, query), [query]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col gap-4 sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <div className="relative shrink-0">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle-foreground"
            aria-hidden="true"
          />
          <label htmlFor="shortcut-search" className="sr-only">
            Search shortcuts
          </label>
          <input
            id="shortcut-search"
            type="search"
            aria-label="Search shortcuts"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by action or key…"
            className="h-8 w-full rounded-md border border-border bg-surface-1 pl-8 pr-2 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus-ring"
          />
        </div>

        {filtered.length > 0 ? (
          <ShortcutList
            groups={filtered}
            className="min-h-0 overflow-y-auto pr-1 columns-1 gap-10 min-[900px]:columns-2"
          />
        ) : (
          <p className="py-8 text-center font-mono text-xs text-subtle-foreground">
            No shortcuts match “{query.trim()}”.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
