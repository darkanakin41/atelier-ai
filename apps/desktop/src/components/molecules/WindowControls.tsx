import { useEffect, useMemo, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = useMemo(() => getCurrentWindow(), []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    win.isMaximized().then((v) => {
      if (!disposed) setMaximized(v);
    });
    win.onResized(() => {
      win.isMaximized().then((v) => {
        if (!disposed) setMaximized(v);
      });
    }).then((fn) => {
      unlisten = fn;
      // Cleanup may run before this promise resolves; invoke the
      // freshly-resolved unlisten immediately so no listener leaks.
      if (disposed) fn();
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [win]);

  return (
    <div className="flex items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Minimize"
            onClick={() => void win.minimize()}
          >
            <Minus className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Minimize</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={maximized ? "Restore" : "Maximize"}
            onClick={() => void win.toggleMaximize()}
          >
            {maximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{maximized ? "Restore" : "Maximize"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            className="hover:bg-primary-fill hover:text-primary-foreground"
            onClick={() => void win.close()}
          >
            <X className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Close</TooltipContent>
      </Tooltip>
    </div>
  );
}
