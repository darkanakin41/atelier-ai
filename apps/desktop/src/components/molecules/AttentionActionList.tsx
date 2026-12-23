import { Kbd } from "@/components/atoms/Kbd";
import { attentionActionClass, type AttentionActionDescriptor } from "@/lib/attentionActions";

export function AttentionActionList({ actions }: { actions: AttentionActionDescriptor[] }) {
  return (
    <div className="space-y-1">
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <button
            key={action.key}
            type="button"
            onClick={action.onClick}
            disabled={action.disabled}
            className={attentionActionClass(action.primary)}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-left">{action.label}</span>
            {action.meta && (
              <span className="shrink-0 font-mono text-micro text-subtle-foreground">{action.meta}</span>
            )}
            {action.hint && <Kbd>{action.hint}</Kbd>}
          </button>
        );
      })}
    </div>
  );
}
