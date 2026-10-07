import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShortcutList } from "@/components/organisms/ShortcutList";
import { shortcutsByScope } from "@/lib/shortcuts";

const GROUPS = shortcutsByScope();

type Props = {
  open: boolean;
  onClose: () => void;
};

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

        <ShortcutList groups={GROUPS} className="min-h-0 overflow-y-auto pr-1 columns-1 gap-10 md:columns-2" />
      </DialogContent>
    </Dialog>
  );
}
