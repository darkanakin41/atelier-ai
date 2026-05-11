import { open } from "@tauri-apps/plugin-dialog";
import { Folder, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AGENTS, useSession, type AgentId } from "@/store/session";

export function SessionBar() {
  const { folder, agent, setFolder, setAgent, launch } = useSession();

  async function pickFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result === "string") setFolder(result);
  }

  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" onClick={pickFolder} className="gap-2">
        <Folder className="size-4" />
        {folder ? (
          <span className="max-w-[40ch] truncate font-mono text-xs">{folder}</span>
        ) : (
          "Pick folder"
        )}
      </Button>

      <select
        className="rounded-md border border-border bg-background px-3 py-1.5 text-sm"
        value={agent}
        onChange={(e) => setAgent(e.target.value as AgentId)}
      >
        {Object.entries(AGENTS).map(([id, def]) => (
          <option key={id} value={id}>
            {def.label}
          </option>
        ))}
      </select>

      <Button disabled={!folder} onClick={launch} className="gap-2">
        <Play className="size-4" />
        Launch
      </Button>
    </div>
  );
}
