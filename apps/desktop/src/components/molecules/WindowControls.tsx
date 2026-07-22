import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = getCurrentWindow();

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
  }, []);

  return (
    <div className="flex items-center gap-0.5 pl-1">
      <Button
        variant="ghost"
        size="icon-sm"
        title="Minimize"
        aria-label="Minimize"
        onClick={() => void win.minimize()}
      >
        <Minus className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title={maximized ? "Restore" : "Maximize"}
        aria-label={maximized ? "Restore" : "Maximize"}
        onClick={() => void win.toggleMaximize()}
      >
        {maximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title="Close"
        aria-label="Close"
        className="hover:bg-primary hover:text-[oklch(0.1_0.01_17)]"
        onClick={() => void win.close()}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}
