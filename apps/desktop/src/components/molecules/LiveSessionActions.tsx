import { MoreHorizontal, Square, X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LiveStatus } from "@/lib/liveSessions";

type Props = {
  status: LiveStatus;
  sessionName: string;
  // Narrow tables move Interrupt and Kill into one "More actions" menu.
  compact?: boolean;
  onAnswer: () => void;
  onInterrupt: () => void;
  onKill: () => void;
};

/** Row actions of a live session: Answer when it needs you, else Interrupt and Kill. */
export function LiveSessionActions({ status, sessionName, compact, onAnswer, onInterrupt, onKill }: Props) {
  if (status === "blocked") {
    return (
      <Button
        size="xs"
        variant="outline"
        onClick={(e) => {
          e.stopPropagation();
          onAnswer();
        }}
        aria-label={`Answer ${sessionName}`}
        aria-keyshortcuts="A"
        className="border-signal-amber/45 bg-signal-amber/10 text-signal-amber hover:bg-signal-amber/15 hover:text-signal-amber"
      >
        Answer
      </Button>
    );
  }

  if (compact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon={MoreHorizontal}
            label={`More actions for ${sessionName}`}
            size="md"
            onClick={(e) => e.stopPropagation()}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {status === "working" && <DropdownMenuItem onSelect={onInterrupt}>Interrupt</DropdownMenuItem>}
          <DropdownMenuItem variant="destructive" onSelect={onKill}>
            Kill session…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
      {status === "working" && (
        <IconButton
          icon={Square}
          label={`Interrupt ${sessionName}`}
          aria-keyshortcuts="I"
          size="md"
          onClick={(e) => {
            e.stopPropagation();
            onInterrupt();
          }}
        />
      )}
      <IconButton
        icon={X}
        label={`Kill ${sessionName}`}
        aria-keyshortcuts="X"
        size="md"
        className="hover:text-destructive"
        onClick={(e) => {
          e.stopPropagation();
          onKill();
        }}
      />
    </div>
  );
}
