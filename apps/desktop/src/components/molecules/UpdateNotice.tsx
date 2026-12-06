import { Chip } from "@/components/atoms/Chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { downloadPercent } from "@/lib/updates";
import { useUpdates } from "@/store/updates";

// The header's view of an update: a new version to install, its download, or
// why it failed. Nothing installs without the user's click.
export function UpdateNotice({ onInstall }: { onInstall: () => void }) {
  const status = useUpdates((s) => s.status);
  const dismiss = useUpdates((s) => s.dismiss);

  if (status.kind === "downloading") {
    const percent = downloadPercent(status);
    return (
      <Chip tone="info" variant="outline" role="status" className="tabular-nums">
        Updating{percent !== undefined && ` ${percent}%`}
      </Chip>
    );
  }

  if (status.kind !== "available" && status.kind !== "error") return null;

  const available = status.kind === "available";
  const tooltip = available
    ? status.update.installable
      ? `Atelier ${status.update.version} is available. Install and restart.`
      : `Atelier ${status.update.version} is available on the releases page.`
    : `Update failed: ${status.message}. Click to dismiss.`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={available ? onInstall : dismiss} className="inline-flex">
          <Chip tone={available ? "info" : "danger"} variant="outline">
            {available ? `Update to ${status.update.version}` : "Update failed"}
            <span className="sr-only">{tooltip}</span>
          </Chip>
        </button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
