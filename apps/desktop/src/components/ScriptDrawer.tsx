import { useState } from "react";
import { X, Loader, CheckCircle, XCircle } from "lucide-react";
import { Terminal } from "@/components/Terminal";

export type DrawerScript = {
  sessionId: string;
  workspaceId: string;
  name: string;
  command: string;
  args: string[];
  cwd: string | undefined;
};

type Status = "running" | "done" | "failed";

type Props = {
  script: DrawerScript;
  onClose: () => void;
};

export function ScriptDrawer({ script, onClose }: Props) {
  const [status, setStatus] = useState<Status>("running");

  return (
    <div className="flex h-full flex-col border-t border-border bg-[#050811]">
      {/* Header */}
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border bg-card/60 px-3">
        <span
          className="font-mono text-[10px] font-semibold tracking-wider"
          style={{ color: "var(--amber)" }}
        >
          ▸
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {script.name}
        </span>

        <span className="ml-2 flex items-center gap-1">
          {status === "running" && (
            <>
              <Loader className="size-2.5 animate-spin text-muted-foreground/50" />
              <span className="font-mono text-[9px] text-muted-foreground/40">running</span>
            </>
          )}
          {status === "done" && (
            <>
              <CheckCircle className="size-2.5" style={{ color: "var(--pulse)" }} />
              <span className="font-mono text-[9px]" style={{ color: "var(--pulse)" }}>done</span>
            </>
          )}
          {status === "failed" && (
            <>
              <XCircle className="size-2.5 text-destructive" />
              <span className="font-mono text-[9px] text-destructive">failed</span>
            </>
          )}
        </span>

        <button
          type="button"
          onClick={onClose}
          className="ml-auto rounded p-0.5 text-muted-foreground/30 transition-colors hover:bg-muted/60 hover:text-muted-foreground"
          title="Close"
        >
          <X className="size-3" />
        </button>
      </div>

      {/* Terminal */}
      <div className="min-h-0 flex-1 p-0.5">
        <Terminal
          key={script.sessionId}
          sessionId={script.sessionId}
          ptyId={script.sessionId}
          kind="terminal"
          // Script runs aren't tied to any agent and never wire onEvent. agentId is
          // genuinely inert here: Terminal only auto-installs status integration for
          // kind === "agent" sessions, so no install call happens for a terminal kind.
          agentId="claude"
          workspaceId={script.workspaceId}
          command={script.command}
          args={script.args}
          cwd={script.cwd}
          visible
          onExit={(exitCode) => setStatus(exitCode === 0 ? "done" : "failed")}
        />
      </div>
    </div>
  );
}
