import { useState } from "react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusDot } from "@/components/atoms/StatusDot";
import { MachineAccounts } from "@/components/organisms/MachineAccounts";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useSettings } from "@/store/settings";
import { useBackend } from "@/store/backend";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SettingsModal({ open, onClose }: Props) {
  const settings = useSettings();
  const { url, online, setUrl } = useBackend();
  const [urlDraft, setUrlDraft] = useState(url);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-w-3xl flex-col gap-6">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Settings
          </DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="general" orientation="vertical" className="gap-6">
          <TabsList variant="line" className="w-32 shrink-0">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="machines">Machines</TabsTrigger>
          </TabsList>

          <div className="min-h-[18rem] flex-1">
            <TabsContent value="general" className="flex flex-col gap-5">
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

              {/* Backend URL */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-backend-url"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Backend URL
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="settings-backend-url"
                    aria-label="Backend URL"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    placeholder="http://localhost:3000"
                    className="font-mono text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUrl(urlDraft)}
                    disabled={urlDraft === url}
                  >
                    Save
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusDot status={online ? "running" : "idle"} />
                  <span className="font-mono text-[10px] text-muted-foreground/60">
                    {online ? "Connected" : "Disconnected"}
                  </span>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="machines">
              <MachineAccounts />
            </TabsContent>
          </div>
        </Tabs>

        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
