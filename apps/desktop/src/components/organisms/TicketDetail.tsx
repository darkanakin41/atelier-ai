import { ExternalLink } from "lucide-react";
import type { Ticket, TicketRef } from "@atelier/shared";
import { Markdown } from "@/components/molecules/Markdown";
import { labelColor, statusColor } from "@/lib/ticketColors";

type Props = {
  ticket: Ticket;
  onSelectRef: (ref: TicketRef) => void;
};

function fmtDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString();
}

export function TicketDetail({ ticket, onSelectRef }: Props) {
  const safeUrl = /^https?:\/\//i.test(ticket.url) ? ticket.url : undefined;
  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-4">
      <div className="flex items-start gap-2">
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground/60">{ticket.key}</span>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noreferrer"
            className="ml-auto shrink-0 text-muted-foreground/50 hover:text-foreground"
            aria-label="Open ticket in browser"
          >
            <ExternalLink className="size-3" />
          </a>
        )}
      </div>

      <h3 className="mt-1 font-mono text-[13px] text-foreground">{ticket.title}</h3>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span style={statusColor(ticket.status)} className="rounded px-1.5 py-px font-mono text-[9px]">
          {ticket.status}
        </span>
        {ticket.assignee && (
          <span className="font-mono text-[9px] text-muted-foreground/50">@{ticket.assignee}</span>
        )}
      </div>

      {ticket.labels.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {ticket.labels.map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-1 py-px font-mono text-[8px]">
              {label}
            </span>
          ))}
        </div>
      )}

      {(ticket.milestone || ticket.author || ticket.createdAt || ticket.updatedAt) && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[9px] text-muted-foreground/60">
          {ticket.milestone && (
            <>
              <dt className="text-muted-foreground/40">Milestone</dt>
              <dd className="text-muted-foreground/90">{ticket.milestone}</dd>
            </>
          )}
          {ticket.author && (
            <>
              <dt className="text-muted-foreground/40">Author</dt>
              <dd className="text-muted-foreground/90">@{ticket.author}</dd>
            </>
          )}
          {ticket.createdAt && (
            <>
              <dt className="text-muted-foreground/40">Created</dt>
              <dd>{fmtDate(ticket.createdAt)}</dd>
            </>
          )}
          {ticket.updatedAt && (
            <>
              <dt className="text-muted-foreground/40">Updated</dt>
              <dd>{fmtDate(ticket.updatedAt)}</dd>
            </>
          )}
        </dl>
      )}

      {ticket.description && <div className="mt-3"><Markdown>{ticket.description}</Markdown></div>}

      {ticket.parent && (
        <div className="mt-4 flex flex-col gap-1">
          <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60">
            Parent
          </span>
          <button
            type="button"
            onClick={() => onSelectRef(ticket.parent!)}
            className="flex items-center gap-2 rounded px-2 py-1 text-left font-mono text-[10px] hover:bg-muted/40"
          >
            <span className="shrink-0 text-muted-foreground/60">{ticket.parent.key}</span>
            <span className="truncate text-foreground">{ticket.parent.title}</span>
          </button>
        </div>
      )}

      {ticket.children.length > 0 && (
        <div className="mt-4 flex flex-col gap-1">
          <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60">
            Children
          </span>
          {ticket.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelectRef(child)}
              className="flex items-center gap-2 rounded px-2 py-1 text-left font-mono text-[10px] hover:bg-muted/40"
            >
              <span className="shrink-0 text-muted-foreground/60">{child.key}</span>
              <span className="truncate text-foreground">{child.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
