import { runningAgentsInCheckout, type GitCheckout } from "@/lib/runningAgents";
import { useConfirm, type ConfirmOptions } from "@/lib/useConfirm";
import { useWorkspaces } from "@/store/workspaces";

type UseWorkingAgentsConfirmReturn = {
  /** Resolves true at once when no agent is at work in the checkout, else asks first. */
  confirmIfAgentsWork: (options: ConfirmOptions) => Promise<boolean>;
  confirmDialogJsx: React.ReactElement;
};

export function useWorkingAgentsConfirm(checkout: GitCheckout): UseWorkingAgentsConfirmReturn {
  const { confirm, confirmDialogJsx } = useConfirm();

  const confirmIfAgentsWork = (options: ConfirmOptions): Promise<boolean> => {
    const { workspaces, layouts } = useWorkspaces.getState();
    const agents = runningAgentsInCheckout(checkout, workspaces, layouts);
    if (agents.length === 0) return Promise.resolve(true);
    const names = [...new Set(agents.map((w) => w.name))].join(", ");
    const count = agents.length === 1 ? "1 agent is" : `${agents.length} agents are`;
    return confirm({ ...options, description: `${count} working in this folder (${names}). ${options.description ?? ""}`.trim() });
  };

  return { confirmIfAgentsWork, confirmDialogJsx };
}
