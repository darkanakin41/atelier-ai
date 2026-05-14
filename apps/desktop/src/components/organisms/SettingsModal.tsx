import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useSettings } from "@/store/settings";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SettingsModal({ open, onClose }: Props) {
  const settings = useSettings();

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm gap-6">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Settings
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          {/* Terminal font size */}
          <div className="flex flex-col gap-2">
            <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
              Terminal font size
            </Label>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="icon-xs"
                onClick={() =>
                  settings.update({ terminalFontSize: Math.max(10, settings.terminalFontSize - 1) })
                }
                disabled={settings.terminalFontSize <= 10}
                aria-label="Decrease font size"
              >
                −
              </Button>
              <span className="w-8 text-center font-mono text-sm tabular-nums">
                {settings.terminalFontSize}
              </span>
              <Button
                variant="outline"
                size="icon-xs"
                onClick={() =>
                  settings.update({ terminalFontSize: Math.min(20, settings.terminalFontSize + 1) })
                }
                disabled={settings.terminalFontSize >= 20}
                aria-label="Increase font size"
              >
                +
              </Button>
              <span className="font-mono text-[10px] text-muted-foreground/50">px</span>
            </div>
          </div>

          {/* Default agent */}
          <div className="flex flex-col gap-2">
            <Label
              htmlFor="settings-default-agent"
              className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
            >
              Default agent
            </Label>
            <Select
              value={settings.defaultAgentId}
              onValueChange={(v) => settings.update({ defaultAgentId: v as AgentId })}
            >
              <SelectTrigger id="settings-default-agent" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(AGENTS).map(([id, def]) => (
                  <SelectItem key={id} value={id}>
                    {def.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
