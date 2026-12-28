import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { BranchBaseList } from "@/components/organisms/BranchBaseList";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { setBranchBase } from "@/lib/branchBase";
import { parseError } from "@/lib/error";

type Props = {
  folder: string;
  remoteHost?: string;
  /** The choice is kept with it, so there is none to make without one. */
  branch: string | null;
  /** The base in use, or null when none is known. */
  base: string | null;
  /** Called once the choice is saved, so that the base can be read again. */
  onChosen: () => void;
};

/** Names the base of the branch checked out in a folder, and lets the user choose another. */
export function BranchBasePicker({ folder, remoteHost, branch, base, onChosen }: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (chosen: string) => {
    if (!branch) return;
    setSaving(true);
    try {
      await setBranchBase(folder, branch, chosen, remoteHost);
      setOpen(false);
      onChosen();
    } catch (e) {
      toast.error(parseError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={!branch}
          aria-label={base ? `Base: ${base}` : undefined}
          title={branch ? base ?? undefined : "Check out a branch to choose its base"}
          className="min-w-0 max-w-full font-mono"
        >
          <span className="truncate">{base ?? "Choose a base"}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80" aria-label="Choose a base">
        <BranchBaseList folder={folder} remoteHost={remoteHost} base={base} disabled={saving} onPick={(chosen) => void save(chosen)} />
      </PopoverContent>
    </Popover>
  );
}
