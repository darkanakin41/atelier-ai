import { Radio } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  isController: boolean;
  // This machine must be paired to take control — nothing to send as
  // requestingMachineId otherwise.
  canTakeControl: boolean;
  busy: boolean;
  onTakeControl: () => void;
  onReleaseControl: () => void;
};

export function ControlHandoffBar({ isController, canTakeControl, busy, onTakeControl, onReleaseControl }: Props) {
  return (
    <div
      className="absolute inset-x-0 top-7 z-20 flex items-center gap-1.5 px-2 py-1 font-mono text-[9px] tracking-widest"
      style={{
        borderBottom: "1px solid color-mix(in srgb, var(--sky) 45%, transparent)",
        background: "color-mix(in srgb, var(--sky) 22%, #0a0a0a)",
        color: "var(--sky)",
      }}
    >
      <Radio className="size-2.5 shrink-0" />
      {isController ? "IN CONTROL" : "WATCHING (READ-ONLY)"}
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto h-4 px-1.5 py-0 font-mono text-[9px] tracking-widest"
        style={{ color: "var(--sky)" }}
        disabled={busy || (!isController && !canTakeControl)}
        onClick={isController ? onReleaseControl : onTakeControl}
      >
        {isController ? "Release control" : "Take control"}
      </Button>
    </div>
  );
}
