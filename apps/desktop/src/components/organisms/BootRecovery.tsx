import { useEffect, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { fetchAppDiagnostics } from "@/lib/appDiagnostics";

type Props = {
  error: string;
  onRetry: () => void;
};

/** Shown when the initial workspace/project load fails — names the failure and
 *  gives the two actions that can actually recover (retry, open config). */
export function BootRecovery({ error, onRetry }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [configDir, setConfigDir] = useState<string | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    fetchAppDiagnostics()
      .then((d) => setConfigDir(d.configDir))
      .catch(() => setConfigDir(null));
  }, []);

  const openConfigFolder = () => {
    if (!configDir) {
      toast.error("Couldn't locate the config folder");
      return;
    }
    revealItemInDir(configDir).catch(() => toast.error("Couldn't open the config folder"));
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-8">
      <div className="flex w-full max-w-md flex-col gap-3">
        <Eyebrow tone="section">Startup</Eyebrow>
        <h1 ref={headingRef} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
          Atelier couldn&apos;t load your workspaces
        </h1>
        <p className="font-mono text-xs text-subtle-foreground">{error}</p>
        <p className="text-xs text-muted-foreground">
          Your workspaces are stored locally. Retry the load, or open the config folder to check the files.
        </p>
        <div className="mt-1 flex flex-wrap gap-2">
          <Button size="sm" onClick={onRetry}>
            Retry
          </Button>
          <Button variant="outline" size="sm" onClick={openConfigFolder} disabled={!configDir}>
            Open config folder
          </Button>
        </div>
      </div>
    </div>
  );
}
