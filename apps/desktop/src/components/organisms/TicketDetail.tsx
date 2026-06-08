import { ExternalLink } from "lucide-react";
import type { Ticket, TicketRef } from "@atelier/shared";
import { Markdown } from "@/components/molecules/Markdown";
import { labelColor, statusColor } from "@/lib/ticketColors";
import { sectionLabelClass } from "@/lib/classNames";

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
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
      {/* Title */}
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-mono text-[9px] text-muted-foreground/40">{ticket.key}</span>
          <h3 className="font-mono text-[13px] leading-snug text-foreground">{ticket.title}</h3>
        </div>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-0.5 shrink-0 text-muted-foreground/35 transition-colors hover:text-muted-foreground"
            aria-label="Open ticket in browser"
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>

      {/* Status + assignee */}
      <div className="flex flex-wrap items-center gap-2">
        <span style={statusColor(ticket.status)} className="rounded px-1.5 py-0.5 font-mono text-[9px]">
          {ticket.status}
        </span>
        {ticket.assignee && (
          <span className="font-mono text-[9px] text-muted-foreground/50">@{ticket.assignee}</span>
        )}
      </div>

      {/* Labels */}
      {ticket.labels.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ticket.labels.map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-1.5 py-0.5 font-mono text-[8px]">
              {label}
            </span>
          ))}
        </div>
      )}

      {/* Metadata */}
      {(ticket.milestone || ticket.author || ticket.createdAt || ticket.updatedAt) && (
        <div className="border-t border-border pt-3">
          <span className={sectionLabelClass}>
            Details
          </span>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-[9px]">
            {ticket.milestone && (
              <>
                <dt className="text-muted-foreground/40">Milestone</dt>
                <dd className="text-muted-foreground/80">{ticket.milestone}</dd>
              </>
            )}
            {ticket.author && (
              <>
                <dt className="text-muted-foreground/40">Author</dt>
                <dd className="text-muted-foreground/80">@{ticket.author}</dd>
              </>
            )}
            {ticket.createdAt && (
              <>
                <dt className="text-muted-foreground/40">Created</dt>
                <dd className="text-muted-foreground/80">{fmtDate(ticket.createdAt)}</dd>
              </>
            )}
            {ticket.updatedAt && (
              <>
                <dt className="text-muted-foreground/40">Updated</dt>
                <dd className="text-muted-foreground/80">{fmtDate(ticket.updatedAt)}</dd>
              </>
            )}
          </dl>
        </div>
      )}

      {/* Description */}
      {ticket.description && (
        <div className="border-t border-border pt-3">
          <span className={sectionLabelClass}>
            Description
          </span>
          <div className="mt-2">
            <Markdown>{ticket.description}</Markdown>
          </div>
        </div>
      )}

      {/* Parent */}
      {ticket.parent && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3">
          <span className={sectionLabelClass}>
            Parent
          </span>
          <button
            type="button"
            onClick={() => onSelectRef(ticket.parent!)}
            className="flex items-center gap-2 rounded px-2 py-1.5 text-left font-mono transition-colors hover:bg-muted/40"
          >
            <span className="shrink-0 text-[9px] text-muted-foreground/50">{ticket.parent.key}</span>
            <span className="truncate text-[10px] text-foreground/80">{ticket.parent.title}</span>
          </button>
        </div>
      )}

      {/* Children */}
      {ticket.children.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3">
          <span className={sectionLabelClass}>
            Children ({ticket.children.length})
          </span>
          {ticket.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelectRef(child)}
              className="flex items-center gap-2 rounded px-2 py-1.5 text-left font-mono transition-colors hover:bg-muted/40"
            >
              <span className="shrink-0 text-[9px] text-muted-foreground/50">{child.key}</span>
              <span className="truncate text-[10px] text-foreground/80">{child.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
