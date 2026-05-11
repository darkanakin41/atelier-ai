import { X } from "lucide-react";
import { Terminal } from "@/components/Terminal";

export type DrawerScript = {
  sessionId: string;
  name: string;
  command: string;
  args: string[];
  cwd: string;
};

type Props = {
  script: DrawerScript;
  onClose: () => void;
};

export function ScriptDrawer({ script, onClose }: Props) {
  return (
    <div className="flex h-56 shrink-0 flex-col border-t border-border bg-[#050811]">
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
          command={script.command}
          args={script.args}
          cwd={script.cwd}
        />
      </div>
    </div>
  );
}
