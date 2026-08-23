import { Upload } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { useWorkspaces } from "@/store/workspaces";
import { AGENTS, type AgentId } from "@/lib/agents";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

type Props = {
  // The project this import is scoped to — ImportWorkspaceButton lives inside
  // ProjectScreen (#275), so the imported workspace always joins the project
  // the user is currently looking at, regardless of the file's own folder.
  projectId: string;
};

export function ImportWorkspaceButton({ projectId }: Props) {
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
      toast.error("Could not import workspace", { description: "The file is not valid JSON." });
      return;
    }
    if (
      typeof data !== "object" ||
      data === null ||
      (data as Record<string, unknown>).version !== 1 ||
      typeof (data as Record<string, unknown>).name !== "string" ||
      typeof (data as Record<string, unknown>).folder !== "string"
    ) {
      toast.error("Could not import workspace", { description: "The file is missing required fields (name, folder)." });
      return;
    }
    const { name, folder, agentId, remoteHost, env, setup, run } = data as {
      name: string;
      folder: string;
      agentId: unknown;
      remoteHost?: unknown;
      env?: unknown;
      setup?: unknown;
      run?: unknown;
    };
    if (typeof agentId !== "string" || !(agentId in AGENTS)) {
      toast.error("Could not import workspace", { description: `Unknown agent "${String(agentId)}".` });
      return;
    }
    // External file is a trust boundary: keep only string-valued env entries.
    const filteredEnv =
      env && typeof env === "object"
        ? Object.fromEntries(
            Object.entries(env as Record<string, unknown>).filter(([, v]) => typeof v === "string"),
          ) as Record<string, string>
        : undefined;
    const cleanEnv = filteredEnv && Object.keys(filteredEnv).length > 0 ? filteredEnv : undefined;
    const resolvedRemoteHost = typeof remoteHost === "string" ? remoteHost : undefined;
    const id = await create({
      name,
      folder,
      agentId: agentId as AgentId,
      remoteHost: resolvedRemoteHost,
      projectId,
      env: cleanEnv,
      setup: typeof setup === "string" ? setup : undefined,
      run: typeof run === "string" ? run : undefined,
    });
    openWorkspace(id);
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton icon={Upload} label="Import workspace" size="md" onClick={() => void handleImport()} />
      </TooltipTrigger>
      <TooltipContent>Import workspace</TooltipContent>
    </Tooltip>
  );
}
