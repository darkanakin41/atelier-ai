import { useState } from "react";
import type { Ticket } from "@atelier/shared";
import { BOARD_COLUMNS, columnForStatus, type ColumnKey } from "@/lib/boardColumns";
import { TicketCard } from "@/components/molecules/TicketCard";
import { cn } from "@/lib/utils";

type Props = {
  tickets: Ticket[];
  selectedId?: string;
  onSelect: (ticket: Ticket) => void;
  onMove: (ticket: Ticket, column: ColumnKey) => void;
  loading: boolean;
};

export function BoardColumns({ tickets, selectedId, onSelect, onMove, loading }: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<ColumnKey | null>(null);

  const byColumn = new Map<ColumnKey, Ticket[]>(BOARD_COLUMNS.map((c) => [c.key, []]));
  for (const t of tickets) byColumn.get(columnForStatus(t.status))!.push(t);

  return (
    <div className="flex h-full flex-1 gap-3 overflow-x-auto p-3">
      {BOARD_COLUMNS.map((col) => {
        const colTickets = byColumn.get(col.key)!;
        return (
          <div key={col.key} className="flex h-full w-72 shrink-0 flex-col">
            <div className="flex items-center gap-2 px-1 pb-2">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: col.color, boxShadow: `0 0 0 3px ${col.color}26` }} />
              <span className="text-[12.5px] font-semibold text-foreground">{col.label}</span>
              <span className="rounded-full bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground/60">
                {colTickets.length}
              </span>
            </div>
            <div
              className={cn(
                "flex flex-1 flex-col gap-2 overflow-y-auto rounded-lg bg-muted/15 p-1.5 pb-8 transition-colors",
                dragOverColumn === col.key && "bg-primary/5 outline-2 outline-offset-[-2px] outline-dashed outline-primary-dim/50",
              )}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverColumn(col.key);
              }}
              onDragLeave={() => setDragOverColumn((cur) => (cur === col.key ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverColumn(null);
                const id = e.dataTransfer.getData("text/plain");
                const ticket = tickets.find((t) => t.id === id);
                if (ticket && columnForStatus(ticket.status) !== col.key) onMove(ticket, col.key);
              }}
            >
              {loading && colTickets.length === 0 ? (
                [...Array(2)].map((_, i) => (
                  <div key={i} className="h-20 animate-pulse rounded-md bg-muted/25" style={{ animationDelay: `${i * 60}ms` }} />
                ))
              ) : colTickets.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-6">
                  <span className="text-[11px] text-muted-foreground/30">No tickets</span>
                </div>
              ) : (
                colTickets.map((t, i) => (
                  <div key={t.id} className="animate-in fade-in slide-in-from-bottom-1" style={{ animationDelay: `${Math.min(i, 8) * 30}ms`, animationDuration: "180ms" }}>
                    <TicketCard
                      ticket={t}
                      selected={t.id === selectedId}
                      onSelect={() => onSelect(t)}
                      dragging={draggingId === t.id}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", t.id);
                        setDraggingId(t.id);
                      }}
                      onDragEnd={() => setDraggingId(null)}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
