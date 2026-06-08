import { useEffect, useRef, useState } from "react";
import type { Provider, Ticket, TicketRef } from "@atelier/shared";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TicketRow } from "@/components/molecules/TicketRow";
import { TicketDetail } from "@/components/organisms/TicketDetail";
import { SendToAgentDialog } from "@/components/organisms/SendToAgentDialog";
import { QueryForm } from "./QueryForm";

type Props = {
  workspaceId?: string;
  mode: "draft" | "saved";
  initialConnectionId?: string;
};

type Query = Record<string, unknown>;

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
  const [listStatus, setListStatus] = useState<"idle" | "loading" | "done" | "error" | "incomplete">("idle");
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [sendTicket, setSendTicket] = useState<Ticket | null>(null);

  useEffect(() => {
    setSelected(null);
  }, [connectionId, debouncedQuery]);

  useEffect(() => {
    if (!connectionId) return;
    let cancelled = false;
    setListStatus("loading");
    client
      .listTickets(connectionId, debouncedQuery)
      .then((rows) => {
        if (cancelled) return;
        setTickets(rows);
        setListStatus("done");
      })
      .catch((err) => {
        if (cancelled) return;
        setListStatus((err as { status?: number }).status === 400 ? "incomplete" : "error");
      });
    return () => {
      cancelled = true;
    };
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

  return (
    <div className="flex h-full w-full">
      <div className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border p-3">
        {mode === "draft" && (
          <div className="flex flex-col gap-1">
            <label htmlFor="board-name" className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60">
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
          variant="outline"
          size="sm"
          className="mt-2"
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
          Save
        </Button>
      </div>

      <div className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-border p-2">
        {!connectionId ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">No connection.</p>
        ) : listStatus === "loading" ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">Loading…</p>
        ) : listStatus === "incomplete" ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">Set a project or group to load tickets.</p>
        ) : listStatus === "error" ? (
          <p className="px-2 py-3 font-mono text-[10px] text-destructive/70">Failed to load tickets.</p>
        ) : tickets.length === 0 ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">No tickets.</p>
        ) : (
          tickets.map((t) => (
            <TicketRow
              key={t.id}
              ticket={t}
              selected={selected?.id === t.id}
              onSelect={() => openTicket(t.id)}
            />
          ))
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {selected ? (
          <>
            <div className="flex justify-end border-b border-border p-2">
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setSendTicket(selected)}>
                <Send className="size-3.5" />
                Send to agent
              </Button>
            </div>
            <TicketDetail ticket={selected} onSelectRef={selectRef} />
          </>
        ) : (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">Select a ticket.</p>
        )}
      </div>

      {sendTicket && (
        <SendToAgentDialog
          ticket={sendTicket}
          open
          onOpenChange={(o) => !o && setSendTicket(null)}
        />
      )}
    </div>
  );
}
