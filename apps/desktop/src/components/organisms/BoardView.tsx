import { useEffect, useRef, useState } from "react";
import type { Provider, Ticket, TicketRef } from "@atelier/shared";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { Send, SlidersHorizontal, Ticket as TicketIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TicketRow } from "@/components/molecules/TicketRow";
import { TicketDetail } from "@/components/organisms/TicketDetail";
import { SendToAgentDialog } from "@/components/organisms/SendToAgentDialog";
import { QueryForm } from "./QueryForm";
import { cn } from "@/lib/utils";
import { sectionLabelClass } from "@/lib/classNames";

type Props = {
  workspaceId?: string;
  mode: "draft" | "saved";
  initialConnectionId?: string;
};

type Query = Record<string, unknown>;

type ListStatus = "idle" | "loading" | "done" | "error" | "incomplete" | "loadingMore" | "errorMore";

export function BoardView({ workspaceId = "", mode, initialConnectionId }: Props) {
  const client = useBackend((s) => s.client);
  const createBoard = useWorkspaces((s) => s.createBoard);
  const openWorkspace = useWorkspaces((s) => s.open);
  const updateBoardQuery = useWorkspaces((s) => s.updateBoardQuery);
  const savedBoard = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.board);

  const connectionId = mode === "saved" ? savedBoard?.connectionId : initialConnectionId;

  const [draftProvider, setDraftProvider] = useState<Provider>("gitlab");

  useEffect(() => {
    if (mode !== "draft" || !initialConnectionId) return;
    void client.getConnections()
      .then((conns) => {
        const found = conns.find((c) => c.id === initialConnectionId);
        if (found) setDraftProvider(found.provider as Provider);
      })
      .catch(() => {
        // getConnections failed; draftProvider stays at the "gitlab" default
      });
  }, [client, mode, initialConnectionId]);

  const provider: Provider = mode === "saved" ? (savedBoard?.provider as Provider ?? "gitlab") : draftProvider;

  const [name, setName] = useState("");
  // Local working copy of the query — the source of truth while mounted. Save persists it to
  // the store, so it intentionally does not resync from the store after mount.
  const [query, setQuery] = useState<Query>(mode === "saved" ? (savedBoard?.query ?? {}) : {});
  const debouncedQuery = useDebouncedValue(query, 400);

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [listStatus, setListStatus] = useState<ListStatus>("idle");
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [isLast, setIsLast] = useState(true);
  const loadSerial = useRef(0);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [sendTicket, setSendTicket] = useState<Ticket | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(true);

  useEffect(() => {
    setSelected(null);
  }, [connectionId, debouncedQuery]);

  useEffect(() => {
    if (!connectionId) return;
    const serial = ++loadSerial.current;
    setListStatus("loading");
    setTickets([]);
    setNextPageToken(undefined);
    setIsLast(true);
    client
      .listTickets(connectionId, debouncedQuery)
      .then(({ tickets, nextPageToken, isLast }) => {
        if (loadSerial.current !== serial) return;
        setTickets(tickets);
        setNextPageToken(nextPageToken);
        setIsLast(isLast);
        setListStatus("done");
      })
      .catch((err) => {
        if (loadSerial.current !== serial) return;
        setListStatus((err as { status?: number }).status === 400 ? "incomplete" : "error");
      });
    return () => {
      loadSerial.current++;
    };
  }, [client, connectionId, debouncedQuery]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<(() => void) | null>(null);

  function loadMore() {
    if (!connectionId || !nextPageToken || isLast) return;
    if (listStatus === "loading" || listStatus === "loadingMore") return;
    const serial = ++loadSerial.current;
    setListStatus("loadingMore");
    client
      .listTickets(connectionId, debouncedQuery, nextPageToken)
      .then(({ tickets: newTickets, nextPageToken: newToken, isLast: newIsLast }) => {
        if (loadSerial.current !== serial) return;
        setTickets((prev) => [...prev, ...newTickets]);
        setNextPageToken(newToken);
        setIsLast(newIsLast);
        setListStatus("done");
      })
      .catch(() => {
        if (loadSerial.current !== serial) return;
        setListStatus("errorMore");
      });
  }

  loadMoreRef.current = loadMore;

  useEffect(() => {
    if (isLast || !sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMoreRef.current?.();
      },
      { threshold: 0.1 },
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [isLast]);

  const detailReq = useRef(0);
  function openTicket(id: string) {
    if (!connectionId) return;
    const req = ++detailReq.current;
    void client.getTicket(connectionId, id).then((t) => {
      if (detailReq.current === req) setSelected(t);
    });
  }

  function selectRef(ref: TicketRef) {
    openTicket(ref.id);
  }

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Filter sidebar */}
      <div
        className={cn(
          "flex shrink-0 flex-col border-r border-border overflow-hidden",
          filtersOpen ? "w-56" : "w-9",
        )}
      >
        <div className="flex h-8 shrink-0 items-center border-b border-border px-2">
          {filtersOpen && (
            <span className={cn("flex-1", sectionLabelClass)}>
              Filters
            </span>
          )}
          <button
            type="button"
            onClick={() => setFiltersOpen(!filtersOpen)}
            title={filtersOpen ? "Hide filters" : "Show filters"}
            className={cn(
              "rounded p-1 text-muted-foreground/35 transition-colors hover:bg-muted/60 hover:text-foreground",
              !filtersOpen && "mx-auto",
            )}
          >
            <SlidersHorizontal className="size-3" />
          </button>
        </div>

        {filtersOpen && (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
            {mode === "draft" && (
              <div className="flex flex-col gap-1">
                <label htmlFor="board-name" className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/40">
                  Board name
                </label>
                <Input
                  id="board-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-7 font-mono text-[10px]"
                />
              </div>
            )}

            <QueryForm provider={provider} value={query} onChange={setQuery} />

            <Button
              size="sm"
              className="mt-1 w-full"
              disabled={mode === "draft" && (!name || !connectionId)}
              onClick={() => {
                if (mode === "draft") {
                  if (!connectionId) return;
                  void createBoard({ name, connectionId, provider, query }).then(openWorkspace);
                } else {
                  void updateBoardQuery(workspaceId, query);
                }
              }}
            >
              {mode === "draft" ? "Save board" : "Save filters"}
            </Button>
          </div>
        )}
      </div>

      {/* Ticket list */}
      <div className="flex w-72 shrink-0 flex-col border-r border-border overflow-hidden">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
          <span className={cn("flex-1", sectionLabelClass)}>
            Tickets
          </span>
          {listStatus === "done" && tickets.length > 0 && (
            <span className="rounded bg-muted/50 px-1.5 py-px font-mono text-[8px] text-muted-foreground/40">
              {tickets.length}
            </span>
          )}
        </div>

        <div className="flex flex-1 flex-col overflow-y-auto p-1.5">
          {!connectionId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
              <span className="font-mono text-[10px] text-muted-foreground/25">No connection.</span>
            </div>
          ) : tickets.length === 0 && listStatus === "loading" ? (
            <div className="flex flex-col gap-1 p-1">
              <span className="sr-only">Loading…</span>
              {[...Array(6)].map((_, i) => (
                <div
                  key={i}
                  className="h-11 animate-pulse rounded bg-muted/25"
                  style={{ animationDelay: `${i * 60}ms` }}
                />
              ))}
            </div>
          ) : tickets.length === 0 && listStatus === "incomplete" ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
              <span className="font-mono text-[10px] leading-relaxed text-muted-foreground/30">
                Set a project or group to load tickets.
              </span>
            </div>
          ) : tickets.length === 0 && listStatus === "error" ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
              <span className="font-mono text-[10px] text-destructive/60">Failed to load tickets.</span>
            </div>
          ) : tickets.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
              <span className="font-mono text-[10px] text-muted-foreground/25">No tickets.</span>
            </div>
          ) : (
            <>
              {tickets.map((t) => (
                <TicketRow
                  key={t.id}
                  ticket={t}
                  selected={selected?.id === t.id}
                  onSelect={() => openTicket(t.id)}
                />
              ))}
              <div ref={sentinelRef} className="h-px" />
              {listStatus === "loadingMore" && (
                <div aria-live="polite" className="flex items-center justify-center py-2">
                  <span className="sr-only">Loading more tickets…</span>
                  <span className="font-mono text-[9px] text-muted-foreground/40">Loading…</span>
                </div>
              )}
              {listStatus === "errorMore" && (
                <div className="flex items-center justify-center gap-2 py-2">
                  <span className="font-mono text-[9px] text-destructive/60">Failed to load more.</span>
                  <button
                    type="button"
                    aria-label="Retry loading more tickets"
                    onClick={() => loadMoreRef.current?.()}
                    className="font-mono text-[9px] text-muted-foreground underline hover:text-foreground"
                  >
                    Retry
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Detail panel */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {selected ? (
          <>
            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
              <span className="shrink-0 font-mono text-[9px] text-muted-foreground/40">{selected.key}</span>
              <div className="flex-1" />
              <Button
                variant="outline"
                size="sm"
                className="h-6 gap-1.5 px-2 font-mono text-[9px]"
                onClick={() => setSendTicket(selected)}
              >
                <Send className="size-3" />
                Send to agent
              </Button>
            </div>
            <TicketDetail ticket={selected} onSelectRef={selectRef} />
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2">
            <TicketIcon className="size-5 text-muted-foreground/15" />
            <span className="font-mono text-[10px] text-muted-foreground/25">Select a ticket.</span>
          </div>
        )}
      </div>

      {sendTicket && (
        <SendToAgentDialog
          ticket={sendTicket}
          connectionId={connectionId!}
          provider={provider}
          open
          onOpenChange={(o) => !o && setSendTicket(null)}
        />
      )}
    </div>
  );
}
