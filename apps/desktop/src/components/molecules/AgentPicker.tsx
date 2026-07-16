import { Check } from "lucide-react";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { SelectItem } from "@/components/ui/select";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable } from "@/store/agentAvailability";

type SelectVariantProps = {
  /** Renders <SelectItem> entries for use inside <SelectContent>. Selection
   *  is reported by the parent <Select onValueChange>, not by this component. */
  variant?: "select";
  selectedId: AgentId;
};

type MenuVariantProps = {
  /** Renders <ContextMenuItem> entries with a Check icon for the selected
   *  agent, for use inside <ContextMenuSubContent>. */
  variant: "menu";
  selectedId: AgentId;
  onSelect: (id: AgentId) => void;
};

type Props = SelectVariantProps | MenuVariantProps;

export function AgentPicker(props: Props) {
  const { selectedId } = props;
  const agentAvailability = useAgentAvailability((s) => s.availability);

  return (
    <>
      {Object.entries(AGENTS).map(([id, def]) => {
        const { label, disabled, title } = agentAvailabilityDisplay(
          def.label,
          isAgentAvailable(agentAvailability, id as AgentId),
        );

        if (props.variant === "menu") {
          return (
            <ContextMenuItem
              key={id}
              disabled={disabled}
              title={title}
              onClick={() => { if (!disabled) props.onSelect(id as AgentId); }}
            >
              {id === selectedId && <Check className="size-3" />}
              <span className={id !== selectedId ? "pl-[15px]" : ""}>{label}</span>
            </ContextMenuItem>
          );
        }

        return (
          <SelectItem key={id} value={id} disabled={disabled} title={title}>
            {label}
          </SelectItem>
        );
      })}
    </>
  );
}
