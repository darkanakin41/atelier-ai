import { useId, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

type Props = {
  open: boolean;
  onPair: (name: string) => Promise<void>;
  onSkip: () => void;
};

export function MachinePairingDialog({ open, onPair, onSkip }: Props) {
  const [name, setName] = useState("");
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();

  async function pair() {
    setPairing(true);
    setError(null);
    try {
      await onPair(name.trim());
    } catch {
      setError("Couldn't pair this machine. Check the backend connection and try again.");
    } finally {
      setPairing(false);
    }
  }

  return (
    <Dialog open={open}>
      <DialogContent className="gap-5" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Name this machine
          </DialogTitle>
          <p className="font-mono text-[10px] text-muted-foreground">
            Workspaces and sessions homed on this machine will show under this name on your other machines.
          </p>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={nameId} className={LABEL_CLASS}>
              Machine name
            </Label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Work laptop"
              className="font-mono text-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim() && !pairing) void pair();
              }}
            />
          </div>

          {error && <p className="font-mono text-[10px] text-destructive">{error}</p>}

          <Button onClick={() => void pair()} disabled={!name.trim() || pairing} className="mt-1">
            {pairing ? "Pairing…" : "Pair this machine"}
          </Button>
          <Button variant="ghost" onClick={onSkip} disabled={pairing}>
            Skip for now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
