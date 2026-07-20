import { ExternalLink } from "lucide-react";
import type { Ticket, TicketRef } from "@atelier/shared";
import { Markdown } from "@/components/molecules/Markdown";
import { labelColor } from "@/lib/ticketColors";
import { statusPillStyle } from "@/lib/boardColumns";
import { sectionLabelClassLg } from "@/lib/classNames";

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
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
      {/* Title */}
      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 text-lg font-semibold leading-snug text-foreground">{ticket.title}</h3>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-0.5 shrink-0 text-muted-foreground/50 transition-colors hover:text-foreground"
            aria-label="Open ticket in browser"
          >
            <ExternalLink className="size-4" />
          </a>
        )}
      </div>

      {/* Status + assignee */}
      <div className="flex flex-wrap items-center gap-2">
        <span style={statusPillStyle(ticket.status)} className="rounded px-2 py-1 text-[12px] font-medium">
          {ticket.status}
        </span>
        {ticket.assignee && (
          <span className="text-[12.5px] text-muted-foreground">@{ticket.assignee}</span>
        )}
      </div>

      {/* Labels */}
      {ticket.labels.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ticket.labels.map((label) => (
            <span key={label} style={labelColor(label)} className="rounded px-2 py-0.5 text-[11.5px] font-medium">
              {label}
            </span>
          ))}
        </div>
      )}

      {/* Metadata */}
      {(ticket.milestone || ticket.author || ticket.createdAt || ticket.updatedAt) && (
        <div className="rounded-lg border border-border bg-muted/20 p-3.5">
          <dl className="grid grid-cols-2 gap-x-5 gap-y-2.5">
            {ticket.milestone && (
              <div>
                <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground/50">Milestone</dt>
                <dd className="text-[12.5px] font-medium text-foreground">{ticket.milestone}</dd>
              </div>
            )}
            {ticket.author && (
              <div>
                <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground/50">Author</dt>
                <dd className="text-[12.5px] font-medium text-foreground">@{ticket.author}</dd>
              </div>
            )}
            {ticket.createdAt && (
              <div>
                <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground/50">Created</dt>
                <dd className="text-[12.5px] font-medium text-foreground">{fmtDate(ticket.createdAt)}</dd>
              </div>
            )}
            {ticket.updatedAt && (
              <div>
                <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground/50">Updated</dt>
                <dd className="text-[12.5px] font-medium text-foreground">{fmtDate(ticket.updatedAt)}</dd>
              </div>
            )}
          </dl>
        </div>
      )}

      {/* Description */}
      {ticket.description && (
        <div className="border-t border-border pt-4">
          <span className={sectionLabelClassLg}>Description</span>
          <div className="mt-2.5 text-[13.5px] leading-[1.7] text-foreground/90">
            <Markdown>{ticket.description}</Markdown>
          </div>
        </div>
      )}

      {/* Parent */}
      {ticket.parent && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          <span className={sectionLabelClassLg}>Parent</span>
          <button
            type="button"
            onClick={() => onSelectRef(ticket.parent!)}
            className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2 text-left transition-colors hover:border-border/80 hover:bg-muted/30"
          >
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">{ticket.parent.key}</span>
            <span className="truncate text-[13px] text-foreground">{ticket.parent.title}</span>
          </button>
        </div>
      )}

      {/* Children */}
      {ticket.children.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          <span className={sectionLabelClassLg}>Children ({ticket.children.length})</span>
          {ticket.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelectRef(child)}
              className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2 text-left transition-colors hover:border-border/80 hover:bg-muted/30"
            >
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">{child.key}</span>
              <span className="truncate text-[13px] text-foreground">{child.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
