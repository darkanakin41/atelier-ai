import { ChevronDown, Plus } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { agentLabel, type AgentId } from "@/lib/agents";

type Props = {
  defaultAgentId: AgentId;
  onNewSession: (agentId: AgentId) => void;
  size?: "md" | "lg";
};

export function NewSessionSplitButton({ defaultAgentId, onNewSession, size = "md" }: Props) {
  return (
    <div role="group" aria-label="New agent session" className="flex shrink-0 items-center">
      <IconButton
        icon={Plus}
        label={`New ${agentLabel(defaultAgentId)} session`}
        size={size}
        className="rounded-r-none"
        onClick={() => onNewSession(defaultAgentId)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon={ChevronDown}
            label="Choose the agent for a new session"
            size={size}
            className="w-4 rounded-l-none"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <AgentPicker variant="menu" item={DropdownMenuItem} selectedId={defaultAgentId} onSelect={onNewSession} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
