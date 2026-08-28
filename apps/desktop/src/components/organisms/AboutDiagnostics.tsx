import { useEffect, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { fetchAppDiagnostics, formatAppDiagnostics, type AppDiagnostics } from "@/lib/appDiagnostics";

export function AboutDiagnostics() {
  const [diagnostics, setDiagnostics] = useState<AppDiagnostics | null>(null);
  // Distinct from "still loading" (diagnostics === null, failed === false) —
  // otherwise a failed fetch would show "Loading diagnostics…" forever, with
  // no way to tell the user anything actually went wrong.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchAppDiagnostics()
      .then(setDiagnostics)
      .catch(() => setFailed(true));
  }, []);

  const handleOpenConfigFolder = () => {
    if (!diagnostics?.configDir) {
      toast.error("Couldn't locate the config folder");
      return;
    }
    revealItemInDir(diagnostics.configDir).catch(() => toast.error("Couldn't open the config folder"));
  };

  const handleCopyDiagnostics = () => {
    if (!diagnostics) return;
    writeText(formatAppDiagnostics(diagnostics))
      .then(() => toast.success("Diagnostics copied"))
      .catch(() => toast.error("Couldn't copy diagnostics"));
  };

  return (
    <div className="flex flex-col gap-3 border-b border-border/40 pb-6">
      <Eyebrow tone="section">Diagnostics</Eyebrow>
      {diagnostics ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-micro text-subtle-foreground">
          <dt>Version</dt>
          <dd className="text-foreground">
            {diagnostics.version} ({diagnostics.commitHash})
          </dd>
          <dt>OS</dt>
          <dd className="text-foreground">
            {diagnostics.os} {diagnostics.osVersion} ({diagnostics.arch})
          </dd>
        </dl>
      ) : (
        <p className="font-mono text-micro text-subtle-foreground">
          {failed ? "Couldn't load diagnostics." : "Loading diagnostics…"}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="outline" size="xs" onClick={handleOpenConfigFolder} disabled={!diagnostics?.configDir}>
          Open config folder
        </Button>
        <Button variant="outline" size="xs" onClick={handleCopyDiagnostics} disabled={!diagnostics}>
          Copy diagnostics
        </Button>
      </div>
    </div>
  );
}
