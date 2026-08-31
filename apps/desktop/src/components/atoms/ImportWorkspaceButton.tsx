import { Upload } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IconButton } from "@/components/atoms/IconButton";
import { useWorkspaces } from "@/store/workspaces";
import { WORKSPACE_FILE_FILTER, parseWorkspaceImportFile } from "@/lib/workspaceImportFile";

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
    try {
      const path = await openDialog({ filters: [WORKSPACE_FILE_FILTER] });
      if (!path || typeof path !== "string") return;
      const raw = await invoke<string>("local_read_file", { path });
      const result = parseWorkspaceImportFile(raw);
      if (!result.ok) {
        toast.error("Could not import workspace", { description: result.error });
        return;
      }
      if (result.droppedInvalidEnvKeys.length > 0) {
        toast.warning("Dropped invalid environment variable name(s) for the remote host", {
          description: result.droppedInvalidEnvKeys.join(", "),
        });
      }
      const { name, folder, agentId, remoteHost, env, setup, run } = result.data;
      const id = await create({ name, folder, agentId, remoteHost, projectId, env, setup, run });
      openWorkspace(id);
    } catch (err) {
      console.error("Could not import workspace", err);
      toast.error("Could not import workspace");
    }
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
