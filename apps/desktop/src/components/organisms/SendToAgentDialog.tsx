import { useId, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Folder } from "lucide-react";
import type { Ticket } from "@atelier/shared";
import { useWorkspaces } from "@/store/workspaces";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable } from "@/store/agentAvailability";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  ticket: Ticket;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const NEW = "__new__";
const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

export function SendToAgentDialog({ ticket, open: isOpen, onOpenChange }: Props) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const sendTicketToAgent = useWorkspaces((s) => s.sendTicketToAgent);
  const workbenches = workspaces.filter((w) => w.type === "workbench");
  const agentAvailability = useAgentAvailability((s) => s.availability);

  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [agentId, setAgentId] = useState<AgentId>("claude");

  const baseId = useId();
  const targetId = `${baseId}-target`;
  const nameId = `${baseId}-name`;
  const agentField = `${baseId}-agent`;

  const isNew = target === NEW;
  const canSend = target !== "" && (!isNew || (!!name.trim() && !!folder));

  async function pickFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result === "string") setFolder(result);
  }

  function send() {
    if (isNew) {
      void sendTicketToAgent({ ticket, target: { kind: "new", name: name.trim(), folder, agentId } });
    } else {
      void sendTicketToAgent({ ticket, target: { kind: "existing", workspaceId: target } });
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Send to agent
          </DialogTitle>
          <p className="font-mono text-[10px] text-muted-foreground">
            <span style={{ color: "var(--amber)" }}>{ticket.key}</span> {ticket.title}
          </p>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={targetId} className={LABEL_CLASS}>
              Workbench
            </Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id={targetId} className="w-full">
                <SelectValue placeholder="Choose a workbench…" />
              </SelectTrigger>
              <SelectContent>
                {workbenches.map((w) => (
                  <SelectItem
                    key={w.id}
                    value={w.id}
                    disabled={!!w.remoteHost}
                    title={w.remoteHost ? "Send-to-agent isn't supported for remote workbenches yet" : undefined}
                  >
                    {w.name}
                  </SelectItem>
                ))}
                <SelectItem value={NEW}>New workbench…</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isNew && (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor={nameId} className={LABEL_CLASS}>
                  Name
                </Label>
                <Input
                  id={nameId}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Workbench name"
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-col gap-2">
                <span className={LABEL_CLASS}>Folder</span>
                <Button
                  variant="outline"
                  onClick={pickFolder}
                  className="w-full justify-start gap-2"
                >
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  {folder ? (
                    <span className="truncate font-mono text-xs">{folder}</span>
                  ) : (
                    <span className="text-muted-foreground">Pick folder…</span>
                  )}
                </Button>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor={agentField} className={LABEL_CLASS}>
                  Agent
                </Label>
                <Select value={agentId} onValueChange={(v) => setAgentId(v as AgentId)}>
                  <SelectTrigger id={agentField} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(AGENTS).map(([id, agent]) => {
                      const { label, disabled, title } = agentAvailabilityDisplay(
                        agent.label,
                        isAgentAvailable(agentAvailability, id as AgentId),
                      );
                      return (
                        <SelectItem key={id} value={id} disabled={disabled} title={title}>
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          <Button onClick={send} disabled={!canSend} className="mt-1">
            Send
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
