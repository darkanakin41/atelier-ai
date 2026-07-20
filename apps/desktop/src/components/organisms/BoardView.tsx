import { useEffect, useRef, useState } from "react";
import type { ListTicketsResponse, Provider, Ticket, TicketRef } from "@atelier/shared";
import { toast } from "sonner";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { BOARD_COLUMNS, type ColumnKey } from "@/lib/boardColumns";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BoardColumns } from "@/components/organisms/BoardColumns";
import { TicketDrawer } from "@/components/organisms/TicketDrawer";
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

type ListStatus = "idle" | "loading" | "done" | "error" | "incomplete";

// Grouping into columns needs the whole matching result set, not just the first page — so
// pages are fetched back-to-back up to this cap rather than lazily on scroll. A single column's
// scroll position no longer has a meaningful relationship to "how much of the board is loaded".
const MAX_AUTO_PAGES = 20;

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
  const [truncated, setTruncated] = useState(false);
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
    setTruncated(false);

    async function loadAll() {
      let collected: Ticket[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_AUTO_PAGES; page++) {
        let res: ListTicketsResponse;
        try {
          res = await client.listTickets(connectionId!, debouncedQuery, pageToken);
        } catch (err) {
          // A later page failing must not blank an already-rendered board: keep what page 0+
          // loaded and surface the failure via a toast. Only a first-page failure (nothing
          // collected yet) propagates to the full-screen error/incomplete states.
          if (collected.length === 0) throw err;
          if (loadSerial.current === serial) toast.error("Failed to load the rest of the tickets.");
          return;
        }
        if (loadSerial.current !== serial) return;
        collected = collected.concat(res.tickets);
        setTickets(collected);
        if (res.isLast || !res.nextPageToken) return;
        pageToken = res.nextPageToken;
        if (page === MAX_AUTO_PAGES - 1) setTruncated(true);
      }
    }

    loadAll()
      .then(() => {
        if (loadSerial.current === serial) setListStatus("done");
      })
      .catch((err) => {
        if (loadSerial.current !== serial) return;
        setListStatus((err as { status?: number }).status === 400 ? "incomplete" : "error");
      });
  }, [client, connectionId, debouncedQuery]);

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

  function moveTicket(ticket: Ticket, column: ColumnKey) {
    const label = BOARD_COLUMNS.find((c) => c.key === column)?.label ?? column;
    setTickets((prev) => prev.map((t) => (t.id === ticket.id ? { ...t, status: label } : t)));
    toast.info(`Moved ${ticket.key} to ${label}`, {
      description: "Preview only — no connector supports writing ticket status yet.",
    });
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

      {/* Board */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
          <span className={cn("flex-1", sectionLabelClass)}>
            Board
          </span>
          {listStatus === "done" && tickets.length > 0 && (
            <span className="rounded bg-muted/50 px-1.5 py-px font-mono text-[8px] text-muted-foreground/40">
              {tickets.length}
              {truncated ? "+" : ""}
            </span>
          )}
        </div>

        {!connectionId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
            <span className="font-mono text-[10px] text-muted-foreground/25">No connection.</span>
          </div>
        ) : listStatus === "incomplete" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <span className="font-mono text-[10px] leading-relaxed text-muted-foreground/30">
              Set a project or group to load tickets.
            </span>
          </div>
        ) : listStatus === "error" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
            <span className="font-mono text-[10px] text-destructive/60">Failed to load tickets.</span>
          </div>
        ) : (
          <BoardColumns
            tickets={tickets}
            selectedId={selected?.id}
            onSelect={(t) => openTicket(t.id)}
            onMove={moveTicket}
            loading={listStatus === "loading"}
          />
        )}
      </div>

      <TicketDrawer
        ticket={selected}
        onOpenChange={(open) => !open && setSelected(null)}
        onSelectRef={selectRef}
        onSendToAgent={setSendTicket}
      />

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
