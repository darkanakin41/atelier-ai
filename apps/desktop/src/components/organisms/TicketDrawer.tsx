import { Send } from "lucide-react";
import type { Ticket, TicketRef } from "@atelier/shared";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { TicketDetail } from "@/components/organisms/TicketDetail";

type Props = {
  ticket: Ticket | null;
  onOpenChange: (open: boolean) => void;
  onSelectRef: (ref: TicketRef) => void;
  onSendToAgent: (ticket: Ticket) => void;
};

export function TicketDrawer({ ticket, onOpenChange, onSelectRef, onSendToAgent }: Props) {
  return (
    <Sheet open={ticket !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-xl" side="right">
        {ticket && (
          <>
            <SheetHeader className="border-b border-border pr-12">
              <SheetTitle className="font-mono text-xs font-normal text-muted-foreground/60">{ticket.key}</SheetTitle>
              <SheetDescription className="sr-only">Ticket details</SheetDescription>
              <Button size="sm" className="mt-2 w-fit gap-1.5" onClick={() => onSendToAgent(ticket)}>
                <Send className="size-3.5" />
                Send to agent
              </Button>
            </SheetHeader>
            <TicketDetail ticket={ticket} onSelectRef={onSelectRef} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
