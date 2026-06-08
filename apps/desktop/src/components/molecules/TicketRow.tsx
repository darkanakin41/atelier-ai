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
      className={cn(
        "flex w-full flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left transition-colors",
        selected ? "bg-muted/60" : "hover:bg-muted/40",
      )}
    >
      <div className="flex w-full items-center gap-2">
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">{ticket.key}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">{ticket.title}</span>
        <span style={statusColor(ticket.status)} className="ml-auto shrink-0 rounded px-1 py-px font-mono text-[9px]">{ticket.status}</span>
      </div>
      {(ticket.labels.length > 0 || ticket.assignee) && (
        <div className="flex w-full flex-wrap items-center gap-1">
          {ticket.labels.map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-1 py-px font-mono text-[8px]">
              {label}
            </span>
          ))}
          {ticket.assignee && (
            <span className="ml-auto font-mono text-[8px] text-muted-foreground/50">@{ticket.assignee}</span>
          )}
        </div>
      )}
    </button>
  );
}
