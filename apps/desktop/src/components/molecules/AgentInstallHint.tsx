import { useState } from "react";
import { Copy } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/atoms/IconButton";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { AGENTS, type AgentId } from "@/lib/agents";
import { installHint, machinePlatform } from "@/lib/agentInstall";

type Props = {
  agentId: AgentId;
  otherAgentAvailable: boolean;
  onRecheck: () => Promise<void>;
};

export function AgentInstallHint({ agentId, otherAgentAvailable, onRecheck }: Props) {
  const [checking, setChecking] = useState(false);
  const [checkedOnce, setCheckedOnce] = useState(false);
  const { label } = AGENTS[agentId];
  const { command, docsUrl } = installHint(agentId, machinePlatform(undefined));

  async function handleRecheck() {
    setChecking(true);
    try {
      await onRecheck();
    } finally {
      setChecking(false);
      setCheckedOnce(true);
    }
  }

  function handleCopy(text: string) {
    writeText(text)
      .then(() => toast.success("Install command copied"))
      .catch(() => toast.error("Couldn't copy the install command"));
  }

  return (
    <InlineBanner tone="attention" role="status" className="flex-col items-stretch gap-2 rounded-md border px-3 py-2 text-left">
      <p className="font-mono text-xs text-foreground">
        {label} isn't installed on this machine.{" "}
        {otherAgentAvailable
          ? "Install it, or pick an installed agent below."
          : "Install it, then check again — a session can't start without an agent CLI."}
      </p>
      {command && (
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-surface-1 px-2 py-1">
          <code className="min-w-0 flex-1 select-text truncate font-mono text-xs">{command}</code>
          <IconButton icon={Copy} label="Copy install command" size="sm" onClick={() => handleCopy(command)} />
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outline" disabled={checking} onClick={() => void handleRecheck()}>
          {checking ? "Checking…" : "Check again"}
        </Button>
        <button
          type="button"
          onClick={() => void openUrl(docsUrl)}
          className="font-mono text-xs underline underline-offset-2 text-subtle-foreground hover:text-foreground"
        >
          {label} install guide
        </button>
        {checkedOnce && !checking && (
          <span className="font-mono text-xs text-subtle-foreground">Still not found.</span>
        )}
      </div>
    </InlineBanner>
  );
}
