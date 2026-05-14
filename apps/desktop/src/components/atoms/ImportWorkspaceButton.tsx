import { Upload } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaces } from "@/store/workspaces";
import { type AgentId } from "@/lib/agents";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

export function ImportWorkspaceButton() {
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

  async function handleImport() {
    const path = await openDialog({ filters: [WORKSPACE_FILE_FILTER] });
    if (!path || typeof path !== "string") return;
    const raw = await invoke<string>("local_read_file", { path });
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("Failed to parse workspace file", path);
      return;
    }
    if (
      typeof data !== "object" ||
      data === null ||
      (data as Record<string, unknown>).version !== 1 ||
      typeof (data as Record<string, unknown>).name !== "string" ||
      typeof (data as Record<string, unknown>).folder !== "string"
    ) {
      console.error("Invalid workspace file", data);
      return;
    }
    const { name, folder, agentId, remoteHost, env } = data as {
      name: string;
      folder: string;
      agentId: AgentId;
      remoteHost?: string | null;
      env?: Record<string, string> | null;
    };
    const id = await create({
      name,
      folder,
      agentId,
      remoteHost: remoteHost ?? undefined,
      env: env ?? undefined,
    });
    openWorkspace(id);
  }

  return (
    <Button variant="ghost" size="icon-xs" onClick={() => void handleImport()} title="Import workspace">
      <Upload className="size-3" />
    </Button>
  );
}
