import type { Ticket } from "@atelier/shared";
import { Link2, GitBranch } from "lucide-react";
import { cn } from "@/lib/utils";
import { labelColor } from "@/lib/ticketColors";
import { hueForName } from "@/lib/nameHue";
import { formatRelativeTime } from "@/lib/time";

type Props = {
  ticket: Ticket;
  selected: boolean;
  onSelect: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  dragging: boolean;
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function updatedLabel(ticket: Ticket): string | null {
  const iso = ticket.updatedAt ?? ticket.createdAt;
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : formatRelativeTime(t);
}

export function TicketCard({ ticket, selected, onSelect, onDragStart, onDragEnd, dragging }: Props) {
  const updated = updatedLabel(ticket);
  return (
    <button
      type="button"
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onSelect}
      style={selected ? { borderLeftColor: "var(--primary)" } : undefined}
      className={cn(
        "flex w-full flex-col items-start gap-2 rounded-md border border-l-2 border-border bg-card px-3 py-2.5 text-left shadow-sm transition-all",
        selected ? "border-l-primary bg-primary/5" : "border-l-transparent hover:-translate-y-px hover:border-border/70 hover:bg-muted/20 hover:shadow-md",
        dragging && "opacity-40",
      )}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-muted-foreground/50">{ticket.key}</span>
        {(ticket.parent || ticket.children.length > 0) && (
          <span className="flex items-center gap-1 text-[10px] text-muted-foreground/50">
            {ticket.parent ? <GitBranch className="size-2.5" /> : <Link2 className="size-2.5" />}
            {ticket.parent ? "sub-task" : `${ticket.children.length} linked`}
          </span>
        )}
      </div>

      <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">{ticket.title}</p>

      {ticket.labels.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {ticket.labels.slice(0, 3).map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-1.5 py-0.5 text-[10px] font-medium">
              {label}
            </span>
          ))}
        </div>
      )}

      <div className="flex w-full items-center gap-2 pt-0.5">
        {ticket.assignee && (
          <span
            className="flex size-[19px] shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-black"
            style={{ backgroundColor: `hsl(${hueForName(ticket.assignee)} 55% 62%)` }}
            title={ticket.assignee}
          >
            {initials(ticket.assignee)}
          </span>
        )}
        {updated && <span className="font-mono text-[10px] text-muted-foreground/40">{updated}</span>}
      </div>
    </button>
  );
}
