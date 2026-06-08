import type { Ticket } from "@atelier/shared";
import { cn } from "@/lib/utils";
import { statusColor, labelColor } from "@/lib/ticketColors";

type Props = {
  ticket: Ticket;
  selected: boolean;
  onSelect: () => void;
};

export function TicketRow({ ticket, selected, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={onSelect}
      style={selected ? { borderColor: "var(--amber)", boxShadow: "0 0 6px var(--amber-glow)" } : undefined}
      className={cn(
        "flex w-full flex-col items-start gap-0.5 rounded border-l-2 px-2 py-2 text-left transition-colors",
        selected ? "border-l-2 bg-muted/50" : "border-transparent hover:bg-muted/30",
      )}
    >
      <div className="flex w-full items-center gap-2 pl-1.5">
        <span className="shrink-0 font-mono text-[9px] text-muted-foreground/40">{ticket.key}</span>
        <span className={cn("min-w-0 flex-1 truncate font-mono text-[10px]", selected ? "text-foreground" : "text-foreground/80")}>
          {ticket.title}
        </span>
        <span style={statusColor(ticket.status)} className="ml-auto shrink-0 rounded px-1 py-px font-mono text-[8px]">
          {ticket.status}
        </span>
      </div>
      {(ticket.labels.length > 0 || ticket.assignee) && (
        <div className="flex w-full flex-wrap items-center gap-1 pl-1.5">
          {ticket.labels.map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-1 py-px font-mono text-[8px]">
              {label}
            </span>
          ))}
          {ticket.assignee && (
            <span className="ml-auto font-mono text-[8px] text-muted-foreground/40">@{ticket.assignee}</span>
          )}
        </div>
      )}
    </button>
  );
}
