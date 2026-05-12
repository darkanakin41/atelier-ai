import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Props = {
  open: boolean;
  onClose: () => void;
};

const SHORTCUTS: { keys: string[]; description: string }[] = [
  { keys: ["Ctrl", "K"], description: "Command palette" },
  { keys: ["Ctrl", "Shift", "T"], description: "New agent session" },
  { keys: ["Ctrl", "Shift", "S"], description: "New terminal" },
  { keys: ["Ctrl", "Shift", "N"], description: "New workspace / launcher" },
  { keys: ["Ctrl", "F"], description: "Search terminal (focus inside terminal)" },
  { keys: ["Esc"], description: "Focus active terminal (focus outside terminal)" },
  { keys: ["↑", "↓"], description: "Navigate workspace list" },
  { keys: ["?"], description: "Show shortcuts (focus outside terminal)" },
  { keys: ["Double-click"], description: "Rename session label" },
];

export function ShortcutsModal({ open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md gap-5" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border">
              <th className="pb-1.5 pr-4 text-left font-mono text-[9px] tracking-[0.2em] text-muted-foreground/50 uppercase font-medium">
                Keys
              </th>
              <th className="pb-1.5 text-left font-mono text-[9px] tracking-[0.2em] text-muted-foreground/50 uppercase font-medium">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {SHORTCUTS.map(({ keys, description }) => (
              <tr key={description} className="border-b border-border/40 last:border-0">
                <td className="py-2 pr-4 align-middle">
                  <span className="flex flex-wrap items-center gap-1">
                    {keys.map((key, i) => (
                      <span key={i} className="flex items-center gap-1">
                        <kbd
                          className="border border-border bg-muted/40 rounded px-1 font-mono text-[9px]"
                          style={{ color: "var(--amber)" }}
                        >
                          {key}
                        </kbd>
                        {i < keys.length - 1 && (
                          <span className="font-mono text-[9px] text-muted-foreground/40">+</span>
                        )}
                      </span>
                    ))}
                  </span>
                </td>
                <td className="py-2 align-middle">
                  <span className="font-mono text-[10px] text-muted-foreground">{description}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}
