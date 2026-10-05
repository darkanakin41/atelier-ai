import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  open: boolean;
  onClose: () => void;
};

type Shortcut = { keys: string[]; description: string; sep?: "+" | "/" };
type Group = { title: string; shortcuts: Shortcut[] };

const GROUPS: Group[] = [
  {
    title: "Global",
    shortcuts: [
      { keys: ["Ctrl", "K"], description: "Command palette" },
      { keys: ["Ctrl", "P"], description: "Fuzzy file open" },
      { keys: ["Ctrl", "Enter"], description: "Go to next agent that needs you" },
      { keys: ["Ctrl", "Shift", "Enter"], description: "Go to previous agent that needs you" },
      { keys: ["Ctrl", "Shift", "T"], description: "New agent session (split down)" },
      { keys: ["Ctrl", "Shift", "S"], description: "New terminal session (split right)" },
      { keys: ["Ctrl", "Alt", "→"], description: "Split focused pane right" },
      { keys: ["Ctrl", "Alt", "↓"], description: "Split focused pane down" },
      { keys: ["Ctrl", "Alt", "H"], description: "Focus left pane" },
      { keys: ["Ctrl", "Alt", "L"], description: "Focus right pane" },
      { keys: ["Ctrl", "Alt", "K"], description: "Focus up pane" },
      { keys: ["Ctrl", "Alt", "J"], description: "Focus down pane" },
      { keys: ["Ctrl", "Alt", "W"], description: "Close focused pane" },
      { keys: ["Ctrl", "Shift", "N"], description: "Dashboard" },
      { keys: ["Ctrl", "Shift", "R"], description: "Toggle pane resize mode" },
      { keys: ["Ctrl", "Shift", "E"], description: "Focus workspace list" },
      { keys: ["Ctrl", "Shift", "B"], description: "Toggle workspace panel" },
      { keys: ["Ctrl", "Shift", "D"], description: "Open panel on the Diff tab" },
      { keys: ["Ctrl", "Shift", "F"], description: "Open panel on the Files tab" },
      { keys: ["↑", "↓"], description: "Navigate workspace list (when focused)", sep: "/" },
      { keys: ["←", "→"], description: "Collapse / expand the focused group", sep: "/" },
      { keys: ["A-Z"], description: "Jump to a workspace by name (when focused)" },
      { keys: ["Esc"], description: "Focus active terminal (outside terminal)" },
      { keys: ["?"], description: "Show shortcuts (outside terminal)" },
      { keys: ["Double-click"], description: "Rename session label" },
    ],
  },
  {
    title: "Terminal",
    shortcuts: [
      { keys: ["Ctrl", "F"], description: "Search terminal output" },
      { keys: ["Shift", "Enter"], description: "Insert line break (don't submit)" },
      { keys: ["Ctrl", "Shift", "C"], description: "Copy selection" },
      { keys: ["Ctrl", "V"], description: "Paste (an image-only clipboard is sent to the agent — experimental)" },
      { keys: ["Ctrl", "Shift", "V"], description: "Paste text" },
      { keys: ["Ctrl", "="], description: "Increase terminal font size" },
      { keys: ["Ctrl", "-"], description: "Decrease terminal font size (replaces readline undo)" },
      { keys: ["Ctrl", "0"], description: "Reset terminal font size" },
      { keys: ["Ctrl", "Click"], description: "Open link" },
      { keys: ["Ctrl", "Shift", "Space"], description: "Enter copy mode" },
    ],
  },
  {
    title: "Resize mode",
    shortcuts: [
      { keys: ["h", "l"], description: "Narrow / widen focused pane", sep: "/" },
      { keys: ["k", "j"], description: "Shorter / taller focused pane", sep: "/" },
      { keys: ["Esc"], description: "Exit resize mode" },
    ],
  },
  {
    title: "Copy mode",
    shortcuts: [
      { keys: ["hjkl"], description: "Move cursor (arrow keys also work)" },
      { keys: ["v"], description: "Start / stop visual selection" },
      { keys: ["y"], description: "Yank selection to clipboard" },
      { keys: ["g", "G"], description: "Jump to top / bottom", sep: "/" },
      { keys: ["0", "$"], description: "Jump to line start / end", sep: "/" },
      { keys: ["Esc", "q"], description: "Exit copy mode", sep: "/" },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-5xl gap-5" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <div className="columns-2 gap-8">
          {GROUPS.map((group) => (
            <div key={group.title} className="break-inside-avoid flex flex-col gap-1.5 mb-5 last:mb-0">
              <Eyebrow tone="section" className="font-medium">
                {group.title}
              </Eyebrow>
              <table className="w-full border-collapse">
                <tbody>
                  {group.shortcuts.map(({ keys, description, sep = "+" }) => (
                    <tr key={description} className="border-b border-border/40 last:border-0">
                      <td className="w-1/2 py-2 pr-4 align-middle">
                        <span className="flex flex-wrap items-center gap-1">
                          {keys.map((key, i) => (
                            <span key={i} className="flex items-center gap-1">
                              <kbd
                                className="border border-border bg-surface-1 rounded-md px-1 font-mono text-micro"
                                style={{ color: "var(--primary)" }}
                              >
                                {key}
                              </kbd>
                              {i < keys.length - 1 && (
                                <span className="font-mono text-micro text-subtle-foreground">{sep}</span>
                              )}
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="py-2 align-middle">
                        <span className="font-mono text-micro text-muted-foreground">{description}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
