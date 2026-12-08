import { useId, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { AccountPicker } from "@/components/molecules/AccountPicker";
import type { AgentId, LaunchOptions } from "@/lib/agents";

export function LaunchPopover({
  agentId,
  remoteHost,
  defaults,
  onLaunch,
  onSaveDefault,
}: {
  agentId: AgentId;
  remoteHost?: string;
  defaults: LaunchOptions;
  onLaunch: (options: LaunchOptions) => void;
  onSaveDefault: (options: LaunchOptions) => void;
}) {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<LaunchOptions>(defaults);
  const [saveDefault, setSaveDefault] = useState(false);

  function onOpenChange(next: boolean) {
    if (next) { setOpts(defaults); setSaveDefault(false); }
    setOpen(next);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="New agent session with options">
              <SlidersHorizontal className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>New agent session with options</TooltipContent>
      </Tooltip>
      <PopoverContent className="w-72 flex flex-col gap-4" align="end">
        {agentId === "claude" && (
          <AccountPicker remoteHost={remoteHost} value={opts.accountId} onChange={(accountId) => setOpts({ ...opts, accountId })} />
        )}
        <LaunchControls agentId={agentId} value={opts} onChange={setOpts} />
        <ToggleRow id={`${baseId}-save-default`} label="Save as workspace default" checked={saveDefault} onChange={setSaveDefault} />
        <Button
          size="sm"
          onClick={() => {
            if (saveDefault) onSaveDefault(opts);
            onLaunch(opts);
            setOpen(false);
          }}
        >
          Launch
        </Button>
      </PopoverContent>
    </Popover>
  );
}
