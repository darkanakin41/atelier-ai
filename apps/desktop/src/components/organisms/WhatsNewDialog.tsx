import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChangelogEntry } from "@/components/molecules/ChangelogEntry";
import type { ChangelogEntry as ChangelogEntryType } from "@/lib/changelogParser";

type Props = {
  open: boolean;
  // Newest first; the first one is the version now running.
  entries: ChangelogEntryType[];
  onClose: () => void;
  onOpenChangelog: () => void;
};

export function WhatsNewDialog({ open, entries, onClose, onOpenChangelog }: Props) {
  const current = entries[0]?.version;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">What's new</DialogTitle>
          <DialogDescription>
            {current ? `Atelier was updated to ${current}.` : "Atelier was updated."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex flex-col gap-4 overflow-y-auto pr-1">
          {entries.map((entry) => (
            <ChangelogEntry key={entry.version} entry={entry} />
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onOpenChangelog}>
            Full changelog
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
