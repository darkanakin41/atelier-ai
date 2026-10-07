import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { ShortcutKeys } from "@/components/molecules/ShortcutKeys";
import { shortcutsByScope } from "@/lib/shortcuts";

type Props = {
  open: boolean;
  onClose: () => void;
};

const GROUPS = shortcutsByScope();

export function ShortcutsModal({ open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100vh-2rem)] flex-col gap-5 sm:max-w-5xl"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto pr-1 columns-1 gap-10 md:columns-2">
          {GROUPS.map((group) => (
            <section key={group.scope} className="break-inside-avoid mb-5 flex flex-col gap-1.5">
              <Eyebrow tone="section" className="font-medium">
                {group.title}
              </Eyebrow>
              <ul>
                {group.shortcuts.map((shortcut) => (
                  <li
                    key={shortcut.id}
                    className="flex items-center justify-between gap-4 border-b border-border/40 py-1.5 last:border-0"
                  >
                    <span className="font-mono text-micro text-muted-foreground">{shortcut.label}</span>
                    <ShortcutKeys keys={shortcut.keys} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
