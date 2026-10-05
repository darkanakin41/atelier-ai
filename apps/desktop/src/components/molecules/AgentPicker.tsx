import { useRef } from "react";
import { Bot, Check } from "lucide-react";
import { SelectItem } from "@/components/ui/select";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable } from "@/store/agentAvailability";
import { cn } from "@/lib/utils";
import type { MenuItemComponent } from "@/lib/menuPrimitives";

type SelectVariantProps = {
  /** Renders <SelectItem> entries for use inside <SelectContent>. Selection
   *  is reported by the parent <Select onValueChange>, not by this component. */
  variant?: "select";
  selectedId: AgentId;
};

type MenuVariantProps = {
  /** Renders `item` entries with a Check icon for the selected agent, for
   *  use inside a context or dropdown menu's sub-content. */
  variant: "menu";
  item: MenuItemComponent;
  selectedId: AgentId;
  onSelect: (id: AgentId) => void;
};

type GridVariantProps = {
  /** Renders each agent as a bordered card button in a 2-column grid,
   *  for use as a standalone picker (not nested in a Select/ContextMenu). */
  variant: "grid";
  selectedId: AgentId;
  onSelect: (id: AgentId) => void;
  /** id of the visible heading that labels this picker (e.g. a FormRow label). */
  "aria-labelledby": string;
};

type Props = SelectVariantProps | MenuVariantProps | GridVariantProps;

export function AgentPicker(props: Props) {
  const { selectedId } = props;
  const agentAvailability = useAgentAvailability((s) => s.availability);
  const buttonRefs = useRef<Partial<Record<AgentId, HTMLButtonElement | null>>>({});

  if (props.variant === "grid") {
    const { onSelect } = props;
    const ids = Object.keys(AGENTS) as AgentId[];
    const enabledIds = ids.filter((id) => isAgentAvailable(agentAvailability, id));
    // Selected agent may be unavailable (e.g. a persisted default whose binary got
    // uninstalled), which disables its radio and drops it out of enabledIds. Fall
    // back to the first enabled agent so the group always has exactly one tab stop.
    const tabStopId = enabledIds.includes(selectedId) ? selectedId : enabledIds[0];

    function moveSelection(delta: 1 | -1) {
      if (enabledIds.length === 0) return;
      const currentIndex = enabledIds.indexOf(selectedId);
      const nextIndex =
        currentIndex === -1
          ? (delta === 1 ? 0 : enabledIds.length - 1)
          : (currentIndex + delta + enabledIds.length) % enabledIds.length;
      const nextId = enabledIds[nextIndex];
      onSelect(nextId);
      buttonRefs.current[nextId]?.focus();
    }

    function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        moveSelection(1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        moveSelection(-1);
      } else if (e.key === "Home" && enabledIds.length > 0) {
        e.preventDefault();
        onSelect(enabledIds[0]);
        buttonRefs.current[enabledIds[0]]?.focus();
      } else if (e.key === "End" && enabledIds.length > 0) {
        e.preventDefault();
        const lastId = enabledIds[enabledIds.length - 1];
        onSelect(lastId);
        buttonRefs.current[lastId]?.focus();
      }
    }

    return (
      // Roving-tabindex composite widget: focus lives on the active radio
      // button (tabStopId, below), not this group container.
      // eslint-disable-next-line jsx-a11y/interactive-supports-focus
      <div
        role="radiogroup"
        aria-labelledby={props["aria-labelledby"]}
        onKeyDown={handleKeyDown}
        className="grid grid-cols-2 gap-2"
      >
        {ids.map((id) => {
          const def = AGENTS[id];
          const { label, disabled, title } = agentAvailabilityDisplay(
            def.label,
            isAgentAvailable(agentAvailability, id),
          );
          const selected = id === selectedId;

          return (
            <button
              key={id}
              ref={(el) => { buttonRefs.current[id] = el; }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={id === tabStopId ? 0 : -1}
              disabled={disabled}
              title={title}
              onClick={() => props.onSelect(id)}
              className={cn(
                "flex items-center gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors",
                "disabled:cursor-not-allowed disabled:opacity-40",
                selected
                  ? "border-primary/50 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground enabled:hover:border-faint-foreground enabled:hover:text-foreground",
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
          const MenuItem = props.item;
          return (
            <MenuItem
              key={id}
              disabled={disabled}
              title={title}
              onClick={() => { if (!disabled) props.onSelect(id as AgentId); }}
            >
              {id === selectedId && <Check className="size-3" />}
              <span className={id !== selectedId ? "pl-[15px]" : ""}>{label}</span>
            </MenuItem>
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
