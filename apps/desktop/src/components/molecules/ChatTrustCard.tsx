import { Button } from "@/components/ui/button";
import { revealHiddenCharacters } from "@/lib/hiddenCharacters";

type Props = {
  agent: string;
  folder: string;
  host?: string;
  onTrust: () => void;
  onOpenInTerminal: () => void;
};

export function ChatTrustCard({ agent, folder, host, onTrust, onOpenInTerminal }: Props) {
  return (
    <div role="region" aria-label="Trust this folder?" className="flex flex-col gap-2 rounded-md border border-signal-amber/40 bg-signal-amber/10 p-3 text-sm">
      <p className="font-medium text-foreground">Trust this folder{host ? ` on ${host}` : ""}?</p>
      <code className="font-mono text-xs break-all text-foreground select-text">{revealHiddenCharacters(folder)}</code>
      <p className="text-muted-foreground">
        A folder can contain hooks and tools that {agent} runs without asking. Trust it only if you know who wrote its files. {agent} has not started yet.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onTrust}>Trust and start</Button>
        <Button size="sm" variant="ghost" onClick={onOpenInTerminal}>Open in terminal</Button>
      </div>
    </div>
  );
}
