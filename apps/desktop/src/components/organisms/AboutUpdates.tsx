import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { downloadPercent } from "@/lib/updates";
import { useInstallUpdate } from "@/lib/useInstallUpdate";
import { useSettings } from "@/store/settings";
import { useUpdates, type UpdateStatus } from "@/store/updates";

function statusLine(status: UpdateStatus): string | null {
  switch (status.kind) {
    case "checking":
      return "Checking for updates…";
    case "upToDate":
      return "Atelier is up to date.";
    case "available":
      return `Atelier ${status.update.version} is available.`;
    case "downloading": {
      const percent = downloadPercent(status);
      return `Downloading Atelier ${status.update.version}${percent !== undefined ? `: ${percent}%` : "…"}`;
    }
    case "error":
      return `Update failed: ${status.message}`;
    case "idle":
      return null;
  }
}

export function AboutUpdates() {
  const status = useUpdates((s) => s.status);
  const check = useUpdates((s) => s.check);
  const checkUpdates = useSettings((s) => s.checkUpdates);
  const update = useSettings((s) => s.update);
  const { requestInstall, confirmDialogJsx } = useInstallUpdate();
  const busy = status.kind === "checking" || status.kind === "downloading";
  const line = statusLine(status);

  return (
    <div className="flex flex-col gap-3 border-b border-border/40 pb-6">
      <Eyebrow tone="section">Updates</Eyebrow>
      <ToggleRow
        id="settings-check-updates"
        label="Check for updates automatically"
        helper="Checks GitHub at startup and every six hours. Nothing installs without your click."
        checked={checkUpdates}
        onChange={(v) => update({ checkUpdates: v })}
      />
      <div className="flex items-center gap-2">
        <Button variant="outline" size="xs" onClick={() => void check()} disabled={busy}>
          Check for updates
        </Button>
        {status.kind === "available" && (
          <Button size="xs" onClick={() => void requestInstall()}>
            {status.update.installable ? "Install and restart" : "Open releases page"}
          </Button>
        )}
      </div>
      {line && (
        <p role="status" className="font-mono text-xs text-subtle-foreground">
          {line}
        </p>
      )}
      {confirmDialogJsx}
    </div>
  );
}
