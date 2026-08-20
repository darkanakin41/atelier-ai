import { Bot, Check } from "lucide-react";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { SelectItem } from "@/components/ui/select";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable } from "@/store/agentAvailability";
import { cn } from "@/lib/utils";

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

type GridVariantProps = {
  /** Renders each agent as a bordered card button in a 2-column grid,
   *  for use as a standalone picker (not nested in a Select/ContextMenu). */
  variant: "grid";
  selectedId: AgentId;
  onSelect: (id: AgentId) => void;
};

type Props = SelectVariantProps | MenuVariantProps | GridVariantProps;

export function AgentPicker(props: Props) {
  const { selectedId } = props;
  const agentAvailability = useAgentAvailability((s) => s.availability);

  if (props.variant === "grid") {
    return (
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(AGENTS).map(([id, def]) => {
          const { label, disabled, title } = agentAvailabilityDisplay(
            def.label,
            isAgentAvailable(agentAvailability, id as AgentId),
          );
          const selected = id === selectedId;

          return (
            <button
              key={id}
              type="button"
              disabled={disabled}
              title={title}
              onClick={() => props.onSelect(id as AgentId)}
              className={cn(
                "flex items-center gap-2 rounded border px-3 py-2 text-left text-xs transition-colors",
                "disabled:cursor-not-allowed disabled:opacity-40",
                selected
                  ? "border-primary/50 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground enabled:hover:border-muted-foreground/40 enabled:hover:text-foreground",
              )}
            >
              <Bot className="size-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    );
  }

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
